import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  AnomalyEvent,
  BLUEPRINT_LIMITS,
  InvestigationSession,
  NoteCategory,
  SessionFieldNote,
  SummaryPoint,
  TeamMemberRecord,
  TeamWorkspace,
  UserProfileDoc,
} from '../types/telemetry';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

// --- Defensive Payload Sanitizers (Verbatim synced with firebase-blueprint.json) ---

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, BLUEPRINT_LIMITS.ID_MAX);
  return cleaned || `id-${Date.now()}`;
}

export function sanitizeCallsign(raw: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9_\- ]/g, '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.CALLSIGN_MAX);
  return cleaned.length >= BLUEPRINT_LIMITS.CALLSIGN_MIN ? cleaned : 'FIELD-01';
}

export function sanitizeInviteCode(raw: string): string {
  const cleaned = raw
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, BLUEPRINT_LIMITS.INVITE_CODE_MAX);
  return cleaned;
}

export function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'EI-';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function clampNumber(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, Number(val.toFixed(4))));
}

function serializeTimestampIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function sanitizeSummaryPoints(points: SummaryPoint[]): SummaryPoint[] {
  const bounded =
    points.length <= BLUEPRINT_LIMITS.MAX_SUMMARY_POINTS
      ? points
      : points.filter(
          (_, idx) =>
            idx % Math.ceil(points.length / BLUEPRINT_LIMITS.MAX_SUMMARY_POINTS) === 0
        );
  return bounded.slice(0, BLUEPRINT_LIMITS.MAX_SUMMARY_POINTS).map((p) => ({
    offsetSec: clampNumber(p.offsetSec, 0, 86400),
    emfDeltaUt: clampNumber(p.emfDeltaUt, 0, 10000),
    acousticDb: clampNumber(p.acousticDb, -120, 20),
    accelRmsMs2: clampNumber(p.accelRmsMs2, 0, 500),
    gyroDegS: clampNumber(p.gyroDegS, 0, 5000),
    anomalyIndex: clampNumber(p.anomalyIndex, 0, 100),
  }));
}

function sanitizeAnomalies(anomalies: AnomalyEvent[]): AnomalyEvent[] {
  return anomalies.slice(0, BLUEPRINT_LIMITS.MAX_ANOMALIES).map((a) => ({
    id: sanitizeId(a.id),
    timestampIso: a.timestampIso.slice(0, 40),
    offsetSec: clampNumber(a.offsetSec, 0, 86400),
    channel: a.channel,
    severity: a.severity,
    value: clampNumber(a.value, -120, 10000),
    threshold: clampNumber(a.threshold, -120, 10000),
    unit: a.unit.slice(0, 16),
    summary: a.summary.slice(0, 180),
  }));
}

// --- User Profile ---

export async function ensureUserProfile(user: User): Promise<UserProfileDoc> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: String(data.uid),
        displayName: String(data.displayName),
        callsign: String(data.callsign),
        activeTeamId: data.activeTeamId ? String(data.activeTeamId) : undefined,
      };
    }
    const baseName = (user.displayName || 'Investigator').slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
    const defaultCallsign = sanitizeCallsign(
      `EI-${baseName.split(' ')[0]?.toUpperCase() || 'UNIT'}-${user.uid.slice(0, 3).toUpperCase()}`
    );
    const payload = {
      uid: user.uid,
      displayName: baseName,
      callsign: defaultCallsign,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      uid: user.uid,
      displayName: baseName,
      callsign: defaultCallsign,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: { displayName?: string; callsign?: string; activeTeamId?: string }
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.displayName !== undefined) {
      payload.displayName = updates.displayName.trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX) || 'Investigator';
    }
    if (updates.callsign !== undefined) {
      payload.callsign = sanitizeCallsign(updates.callsign);
    }
    if (updates.activeTeamId !== undefined) {
      payload.activeTeamId = updates.activeTeamId ? sanitizeId(updates.activeTeamId) : '';
    }
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Teams & Collaboration ---

export async function createTeamWorkspace(
  user: User,
  profile: UserProfileDoc,
  name: string,
  region: string
): Promise<TeamWorkspace> {
  const cleanName = name.trim().slice(0, BLUEPRINT_LIMITS.TEAM_NAME_MAX);
  const cleanRegion = (region.trim() || 'Field Operations').slice(0, BLUEPRINT_LIMITS.REGION_MAX);
  if (cleanName.length < BLUEPRINT_LIMITS.TEAM_NAME_MIN) {
    throw new Error('Team name must be at least 2 characters.');
  }
  const teamId = sanitizeId(`team-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
  const inviteCode = generateInviteCode();
  const path = `teams/${teamId}`;

  try {
    const batch = writeBatch(db);
    const teamRef = doc(db, 'teams', teamId);
    const memberRef = doc(db, 'teams', teamId, 'members', user.uid);
    const membershipRef = doc(db, 'users', user.uid, 'memberships', teamId);

    batch.set(teamRef, {
      id: teamId,
      name: cleanName,
      region: cleanRegion,
      ownerId: user.uid,
      inviteCode,
      memberUids: [user.uid],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(memberRef, {
      uid: user.uid,
      teamId,
      displayName: profile.displayName.slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX),
      callsign: sanitizeCallsign(profile.callsign),
      role: 'lead',
      inviteCode,
      joinedAt: serverTimestamp(),
    });

    batch.set(membershipRef, {
      teamId,
      teamName: cleanName,
      role: 'lead',
      joinedAt: serverTimestamp(),
    });

    await batch.commit();
    return {
      id: teamId,
      name: cleanName,
      region: cleanRegion,
      ownerId: user.uid,
      inviteCode,
      memberUids: [user.uid],
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function joinTeamWorkspace(
  user: User,
  profile: UserProfileDoc,
  rawTeamId: string,
  rawInviteCode: string
): Promise<TeamWorkspace> {
  const teamId = sanitizeId(rawTeamId.trim());
  const inviteCode = sanitizeInviteCode(rawInviteCode.trim());
  if (inviteCode.length < BLUEPRINT_LIMITS.INVITE_CODE_MIN) {
    throw new Error('Invite code must be at least 6 characters.');
  }
  const path = `teams/${teamId}/members/${user.uid}`;

  try {
    const batch = writeBatch(db);
    const teamRef = doc(db, 'teams', teamId);
    const memberRef = doc(db, 'teams', teamId, 'members', user.uid);
    const membershipRef = doc(db, 'users', user.uid, 'memberships', teamId);

    batch.set(memberRef, {
      uid: user.uid,
      teamId,
      displayName: profile.displayName.slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX),
      callsign: sanitizeCallsign(profile.callsign),
      role: 'investigator',
      inviteCode,
      joinedAt: serverTimestamp(),
    });

    batch.update(teamRef, {
      memberUids: arrayUnion(user.uid),
      updatedAt: serverTimestamp(),
    });

    batch.set(membershipRef, {
      teamId,
      teamName: teamId,
      role: 'investigator',
      joinedAt: serverTimestamp(),
    });

    await batch.commit();

    // Now that membership is active, fetch canonical team metadata and update local membership label
    const teamSnap = await getDoc(teamRef);
    const data = teamSnap.data();
    const realName = data?.name ? String(data.name) : teamId;
    await updateDoc(membershipRef, { teamName: realName });

    return {
      id: teamId,
      name: realName,
      region: String(data?.region ?? 'Field Operations'),
      ownerId: String(data?.ownerId ?? ''),
      inviteCode: String(data?.inviteCode ?? inviteCode),
      memberUids: Array.isArray(data?.memberUids) ? data.memberUids.map(String) : [user.uid],
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function leaveTeamWorkspace(user: User, teamId: string): Promise<void> {
  const path = `teams/${teamId}/members/${user.uid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'teams', teamId, 'members', user.uid));
    batch.update(doc(db, 'teams', teamId), {
      memberUids: arrayRemove(user.uid),
      updatedAt: serverTimestamp(),
    });
    batch.delete(doc(db, 'users', user.uid, 'memberships', teamId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUserTeams(
  uid: string,
  onTeams: (teams: TeamWorkspace[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'teams';
  const q = query(collection(db, 'teams'), where('memberUids', 'array-contains', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: TeamWorkspace[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: String(data.name ?? d.id),
          region: String(data.region ?? 'Field Operations'),
          ownerId: String(data.ownerId ?? ''),
          inviteCode: String(data.inviteCode ?? ''),
          memberUids: Array.isArray(data.memberUids) ? data.memberUids.map(String) : [],
        };
      });
      onTeams(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function fetchTeamMembers(team: TeamWorkspace): Promise<TeamMemberRecord[]> {
  const members: TeamMemberRecord[] = [];
  for (const uid of team.memberUids.slice(0, BLUEPRINT_LIMITS.MAX_TEAM_MEMBERS)) {
    const path = `teams/${team.id}/members/${uid}`;
    try {
      const snap = await getDoc(doc(db, 'teams', team.id, 'members', uid));
      if (snap.exists()) {
        const d = snap.data();
        members.push({
          uid: String(d.uid),
          teamId: String(d.teamId),
          displayName: String(d.displayName),
          callsign: String(d.callsign),
          role: d.role === 'lead' ? 'lead' : 'investigator',
          inviteCode: String(d.inviteCode),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }
  return members;
}

// --- Investigation Session Cloud Sync ---

export async function uploadSessionToCloud(
  user: User,
  session: InvestigationSession,
  team?: TeamWorkspace | null
): Promise<void> {
  const cleanId = sanitizeId(session.id);
  const authorizedUids = team
    ? Array.from(new Set([user.uid, ...team.memberUids])).slice(0, BLUEPRINT_LIMITS.MAX_TEAM_MEMBERS)
    : [user.uid];

  const payload: Record<string, unknown> = {
    id: cleanId,
    ownerId: user.uid,
    ownerCallsign: sanitizeCallsign(session.ownerCallsign),
    title: (session.title.trim() || 'Field Investigation').slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
    location: (session.location.trim() || 'Unspecified Sector').slice(0, BLUEPRINT_LIMITS.LOCATION_MAX),
    startedAtIso: session.startedAtIso.slice(0, 40),
    endedAtIso: session.endedAtIso.slice(0, 40),
    durationSec: clampNumber(session.durationSec, 0, 86400),
    sampleRateHz: clampNumber(session.sampleRateHz, 1, 200),
    totalSamples: clampNumber(session.totalSamples, 0, 1000000),
    anomalyCount: clampNumber(session.anomalyCount, 0, 10000),
    peakEmfUt: clampNumber(session.peakEmfUt, 0, 10000),
    peakAcousticDb: clampNumber(session.peakAcousticDb, -120, 20),
    peakAccelMs2: clampNumber(session.peakAccelMs2, 0, 500),
    peakGyroDegS: clampNumber(session.peakGyroDegS, 0, 5000),
    sensorMode: session.sensorMode,
    summaryPoints: sanitizeSummaryPoints(session.summaryPoints),
    anomalies: sanitizeAnomalies(session.anomalies),
    authorizedUids,
    notesSummary: (session.notesSummary ?? '').slice(0, BLUEPRINT_LIMITS.NOTES_SUMMARY_MAX),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (team) {
    payload.teamId = team.id;
  }

  const targetPath = team
    ? `teams/${team.id}/sessions/${cleanId}`
    : `users/${user.uid}/sessions/${cleanId}`;
  const targetRef = team
    ? doc(db, 'teams', team.id, 'sessions', cleanId)
    : doc(db, 'users', user.uid, 'sessions', cleanId);

  try {
    await setDoc(targetRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, targetPath);
  }
}

export async function updateCloudSessionMeta(
  user: User,
  session: InvestigationSession,
  updates: { title?: string; location?: string; notesSummary?: string }
): Promise<void> {
  const isTeam = session.source === 'team_cloud' && Boolean(session.teamId);
  const path = isTeam
    ? `teams/${session.teamId}/sessions/${session.id}`
    : `users/${user.uid}/sessions/${session.id}`;
  const ref = isTeam
    ? doc(db, 'teams', session.teamId!, 'sessions', session.id)
    : doc(db, 'users', user.uid, 'sessions', session.id);

  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.title !== undefined) {
    payload.title = updates.title.trim().slice(0, BLUEPRINT_LIMITS.TITLE_MAX) || session.title;
  }
  if (updates.location !== undefined) {
    payload.location = updates.location.trim().slice(0, BLUEPRINT_LIMITS.LOCATION_MAX) || session.location;
  }
  if (updates.notesSummary !== undefined) {
    payload.notesSummary = updates.notesSummary.slice(0, BLUEPRINT_LIMITS.NOTES_SUMMARY_MAX);
  }

  try {
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudSession(
  user: User,
  session: InvestigationSession
): Promise<void> {
  const isTeam = session.source === 'team_cloud' && Boolean(session.teamId);
  const path = isTeam
    ? `teams/${session.teamId}/sessions/${session.id}`
    : `users/${user.uid}/sessions/${session.id}`;
  const ref = isTeam
    ? doc(db, 'teams', session.teamId!, 'sessions', session.id)
    : doc(db, 'users', user.uid, 'sessions', session.id);

  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function mapCloudSessionDoc(
  id: string,
  data: Record<string, unknown>,
  source: 'personal_cloud' | 'team_cloud'
): InvestigationSession {
  return {
    id,
    ownerId: String(data.ownerId ?? ''),
    ownerCallsign: String(data.ownerCallsign ?? 'FIELD-01'),
    teamId: data.teamId ? String(data.teamId) : undefined,
    title: String(data.title ?? 'Field Investigation'),
    location: String(data.location ?? 'Unspecified Sector'),
    startedAtIso: String(data.startedAtIso ?? new Date().toISOString()),
    endedAtIso: String(data.endedAtIso ?? new Date().toISOString()),
    durationSec: Number(data.durationSec ?? 0),
    sampleRateHz: (Number(data.sampleRateHz ?? 60) as InvestigationSession['sampleRateHz']),
    totalSamples: Number(data.totalSamples ?? 0),
    anomalyCount: Number(data.anomalyCount ?? 0),
    peakEmfUt: Number(data.peakEmfUt ?? 0),
    peakAcousticDb: Number(data.peakAcousticDb ?? -60),
    peakAccelMs2: Number(data.peakAccelMs2 ?? 0),
    peakGyroDegS: Number(data.peakGyroDegS ?? 0),
    sensorMode: (data.sensorMode as InvestigationSession['sensorMode']) ?? 'calibrated-sim',
    summaryPoints: Array.isArray(data.summaryPoints) ? (data.summaryPoints as SummaryPoint[]) : [],
    anomalies: Array.isArray(data.anomalies) ? (data.anomalies as AnomalyEvent[]) : [],
    authorizedUids: Array.isArray(data.authorizedUids) ? data.authorizedUids.map(String) : [],
    notesSummary: data.notesSummary ? String(data.notesSummary) : '',
    syncStatus: 'synced',
    source,
    updatedAtIso: serializeTimestampIso(data.updatedAt),
  };
}

export function subscribePersonalCloudSessions(
  uid: string,
  onSessions: (sessions: InvestigationSession[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `users/${uid}/sessions`;
  const q = query(
    collection(db, 'users', uid, 'sessions'),
    where('ownerId', '==', uid),
    orderBy('startedAtIso', 'desc')
  );
  return onSnapshot(
    q,
    (snapshot) => {
      onSessions(snapshot.docs.map((d) => mapCloudSessionDoc(d.id, d.data(), 'personal_cloud')));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export function subscribeTeamCloudSessions(
  teamId: string,
  uid: string,
  onSessions: (sessions: InvestigationSession[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `teams/${teamId}/sessions`;
  const q = query(
    collection(db, 'teams', teamId, 'sessions'),
    where('authorizedUids', 'array-contains', uid)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapCloudSessionDoc(d.id, d.data(), 'team_cloud'))
        .sort((a, b) => b.startedAtIso.localeCompare(a.startedAtIso));
      onSessions(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

// Sync authorizedUids when a Team Lead views a team whose roster grew
export async function syncTeamSessionsAuthorizedUids(team: TeamWorkspace): Promise<void> {
  const path = `teams/${team.id}/sessions`;
  try {
    const q = query(
      collection(db, 'teams', team.id, 'sessions'),
      where('authorizedUids', 'array-contains', team.ownerId)
    );
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const existingUids: string[] = Array.isArray(d.data().authorizedUids)
        ? d.data().authorizedUids.map(String)
        : [];
      const missing = team.memberUids.some((m) => !existingUids.includes(m));
      if (missing) {
        await updateDoc(d.ref, {
          authorizedUids: team.memberUids.slice(0, BLUEPRINT_LIMITS.MAX_TEAM_MEMBERS),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Team Session Field Notes ---

export async function addSessionFieldNote(
  user: User,
  profile: UserProfileDoc,
  team: TeamWorkspace,
  sessionId: string,
  offsetSeconds: number,
  category: NoteCategory,
  message: string
): Promise<void> {
  const cleanMsg = message.trim().slice(0, BLUEPRINT_LIMITS.FIELD_NOTE_MAX);
  if (!cleanMsg) throw new Error('Note message cannot be empty.');
  const noteId = sanitizeId(`note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
  const path = `teams/${team.id}/sessions/${sessionId}/notes/${noteId}`;

  try {
    await setDoc(doc(db, 'teams', team.id, 'sessions', sessionId, 'notes', noteId), {
      id: noteId,
      teamId: team.id,
      sessionId: sanitizeId(sessionId),
      authorId: user.uid,
      authorCallsign: sanitizeCallsign(profile.callsign),
      offsetSeconds: clampNumber(offsetSeconds, 0, 86400),
      category,
      message: cleanMsg,
      authorizedUids: Array.from(new Set([user.uid, ...team.memberUids])).slice(
        0,
        BLUEPRINT_LIMITS.MAX_TEAM_MEMBERS
      ),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeSessionFieldNotes(
  teamId: string,
  sessionId: string,
  uid: string,
  onNotes: (notes: SessionFieldNote[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `teams/${teamId}/sessions/${sessionId}/notes`;
  const q = query(
    collection(db, 'teams', teamId, 'sessions', sessionId, 'notes'),
    where('authorizedUids', 'array-contains', uid)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const notes: SessionFieldNote[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            teamId: String(data.teamId),
            sessionId: String(data.sessionId),
            authorId: String(data.authorId),
            authorCallsign: String(data.authorCallsign),
            offsetSeconds: Number(data.offsetSeconds ?? 0),
            category: (data.category as NoteCategory) ?? 'environmental',
            message: String(data.message ?? ''),
            authorizedUids: Array.isArray(data.authorizedUids) ? data.authorizedUids.map(String) : [],
            createdAtIso: serializeTimestampIso(data.createdAt),
          };
        })
        .sort((a, b) => a.offsetSeconds - b.offsetSeconds);
      onNotes(notes);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}
