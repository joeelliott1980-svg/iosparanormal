import React, { useEffect, useState } from 'react';
import {
  Check,
  CloudUpload,
  Copy,
  LogIn,
  LogOut,
  Plus,
  UserPlus,
  Users,
} from 'lucide-react';
import { User } from 'firebase/auth';
import {
  InvestigationSession,
  TeamMemberRecord,
  TeamWorkspace,
  UserProfileDoc,
} from '../types/telemetry';
import {
  createTeamWorkspace,
  fetchTeamMembers,
  joinTeamWorkspace,
  leaveTeamWorkspace,
  signInWithGoogle,
  signOutUser,
  syncTeamSessionsAuthorizedUids,
  updateUserProfile,
} from '../services/firebase';

interface Props {
  user: User | null;
  authReady: boolean;
  profile: UserProfileDoc | null;
  onProfileUpdated: (next: UserProfileDoc) => void;
  teams: TeamWorkspace[];
  activeTeam: TeamWorkspace | null;
  onSelectActiveTeam: (teamId: string) => void;
  teamSessions: InvestigationSession[];
  pendingLocalCount: number;
  isOnline: boolean;
  onSyncAllPending: () => Promise<number>;
  onInspectSession: (sessionId: string) => void;
}

export const TeamView: React.FC<Props> = ({
  user,
  authReady,
  profile,
  onProfileUpdated,
  teams,
  activeTeam,
  onSelectActiveTeam,
  teamSessions,
  pendingLocalCount,
  isOnline,
  onSyncAllPending,
  onInspectSession,
}) => {
  const [callsignInput, setCallsignInput] = useState(profile?.callsign ?? '');
  const [savingCallsign, setSavingCallsign] = useState(false);

  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamRegion, setNewTeamRegion] = useState('');
  const [creatingTeam, setCreatingTeam] = useState(false);

  const [joinTeamId, setJoinTeamId] = useState('');
  const [joinInviteCode, setJoinInviteCode] = useState('');
  const [joiningTeam, setJoiningTeam] = useState(false);

  const [members, setMembers] = useState<TeamMemberRecord[]>([]);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [syncingQueue, setSyncingQueue] = useState(false);

  useEffect(() => {
    setCallsignInput(profile?.callsign ?? '');
  }, [profile?.callsign]);

  useEffect(() => {
    if (!activeTeam || !user) {
      setMembers([]);
      return;
    }
    let cancelled = false;
    void fetchTeamMembers(activeTeam)
      .then((list) => {
        if (!cancelled) setMembers(list);
      })
      .catch(() => {
        if (!cancelled) setMembers([]);
      });

    // If current user is team owner, keep existing sessions authorized for newly joined teammates
    if (activeTeam.ownerId === user.uid && activeTeam.memberUids.length > 1) {
      void syncTeamSessionsAuthorizedUids(activeTeam).catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id, activeTeam?.memberUids.join(','), user?.uid]);

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      setFeedback(`${label}: ${text}`);
    }
  };

  const handleSignIn = async () => {
    setErrorMsg(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  };

  const handleSaveCallsign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setSavingCallsign(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await updateUserProfile(user.uid, { callsign: callsignInput });
      onProfileUpdated({ ...profile, callsign: callsignInput.trim() || profile.callsign });
      setFeedback('Investigator callsign updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update callsign.');
    } finally {
      setSavingCallsign(false);
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setCreatingTeam(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const created = await createTeamWorkspace(user, profile, newTeamName, newTeamRegion);
      onSelectActiveTeam(created.id);
      setNewTeamName('');
      setNewTeamRegion('');
      setFeedback(`Team "${created.name}" created. Share Team ID and Invite Code with your investigators.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create team.');
    } finally {
      setCreatingTeam(false);
    }
  };

  const handleJoinTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setJoiningTeam(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const joined = await joinTeamWorkspace(user, profile, joinTeamId, joinInviteCode);
      onSelectActiveTeam(joined.id);
      setJoinTeamId('');
      setJoinInviteCode('');
      setFeedback(`Joined team "${joined.name}". Shared sessions will now synchronize automatically.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not join team. Verify the Team ID and Invite Code.'
      );
    } finally {
      setJoiningTeam(false);
    }
  };

  const handleLeaveTeam = async () => {
    if (!user || !activeTeam) return;
    setErrorMsg(null);
    setFeedback(null);
    try {
      await leaveTeamWorkspace(user, activeTeam.id);
      setFeedback(`Left team "${activeTeam.name}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to leave team.');
    }
  };

  const handleSyncPending = async () => {
    setSyncingQueue(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const syncedCount = await onSyncAllPending();
      setFeedback(`Synchronized ${syncedCount} offline session${syncedCount === 1 ? '' : 's'} to cloud.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to sync queued sessions.');
    } finally {
      setSyncingQueue(false);
    }
  };

  if (!authReady) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] p-8 text-center text-sm text-slate-500 dark:text-slate-400">
        Connecting to cloud authentication...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-2xl mx-auto rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] p-6 sm:p-8 space-y-5">
        <div className="space-y-2">
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
            Team Cloud Synchronization
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Sign in with Google to synchronize investigation logs across your team in real time, share timestamped waveform annotations, and back up offline IndexedDB recordings to encrypted cloud storage.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 text-xs text-slate-600 dark:text-slate-300">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B17] p-3.5 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-white">Invite-Gated Teams</div>
            <p className="leading-relaxed">Create field teams protected by verified invite codes and roster access control.</p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B17] p-3.5 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-white">Offline Queue Sync</div>
            <p className="leading-relaxed">Record in basements with zero signal; queued sessions upload automatically once reconnected.</p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B17] p-3.5 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-white">Shared Annotations</div>
            <p className="leading-relaxed">Pin observations to exact millisecond offsets on shared session waveforms.</p>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-[#E11D8F]/40 bg-[#E11D8F]/10 p-3 text-xs text-[#E11D8F] dark:text-[#F472B6]">
            {errorMsg}
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleSignIn()}
          className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-medium transition-colors"
        >
          <LogIn className="w-4 h-4" />
          Sign In with Google
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Feedback Banners */}
      {feedback && (
        <div className="rounded-xl border border-[#2563EB]/40 bg-[#2563EB]/10 px-4 py-3 text-xs text-slate-800 dark:text-slate-100">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-[#E11D8F]/40 bg-[#E11D8F]/10 px-4 py-3 text-xs text-[#E11D8F] dark:text-[#F472B6]">
          {errorMsg}
        </div>
      )}

      {/* Offline Queue Sync Banner */}
      {pendingLocalCount > 0 && (
        <div className="rounded-2xl border border-[#E11D8F]/40 bg-white dark:bg-[#0B1222] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-700 dark:text-slate-200">
            <strong className="text-[#E11D8F] dark:text-[#F472B6]">
              {pendingLocalCount} offline recording{pendingLocalCount === 1 ? '' : 's'}
            </strong>{' '}
            waiting in local IndexedDB sync queue.
          </div>
          <button
            type="button"
            disabled={!isOnline || syncingQueue}
            onClick={() => void handleSyncPending()}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-lg bg-[#E11D8F] hover:bg-[#BE185D] disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
          >
            <CloudUpload className="w-4 h-4" />
            {syncingQueue ? 'Uploading...' : 'Sync Pending Now'}
          </button>
        </div>
      )}

      {/* Account & Callsign Row */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-base font-semibold text-slate-900 dark:text-white">
            {profile?.displayName ?? user.displayName ?? 'Investigator'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {user.email} · Active Callsign: <span className="font-mono text-slate-800 dark:text-slate-200">{profile?.callsign}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <form onSubmit={handleSaveCallsign} className="flex items-center gap-2">
            <input
              type="text"
              maxLength={32}
              value={callsignInput}
              onChange={(e) => setCallsignInput(e.target.value)}
              placeholder="Callsign (e.g. EI-ALPHA)"
              aria-label="Investigator Callsign"
              className="min-h-[42px] w-44 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] px-3 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-[#2563EB]"
            />
            <button
              type="submit"
              disabled={savingCallsign}
              className="min-h-[42px] px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium whitespace-nowrap"
            >
              {savingCallsign ? 'Saving...' : 'Save Callsign'}
            </button>
          </form>

          <button
            type="button"
            onClick={() => void signOutUser()}
            className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[#E11D8F] text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Team Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Columns: Active Team Details & Shared Feed */}
        <div className="lg:col-span-7 space-y-5">
          {teams.length > 0 && activeTeam ? (
            <>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Active Team Workspace · {activeTeam.region}
                    </div>
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-white mt-0.5">
                      {activeTeam.name}
                    </h2>
                  </div>

                  {teams.length > 1 && (
                    <select
                      aria-label="Switch active team"
                      value={activeTeam.id}
                      onChange={(e) => onSelectActiveTeam(e.target.value)}
                      className="min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] px-3 text-xs text-slate-900 dark:text-white"
                    >
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Invite Credentials */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B17] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Team ID</div>
                      <div className="text-xs font-mono text-slate-900 dark:text-white truncate">
                        {activeTeam.id}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText('Team ID', activeTeam.id)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                      aria-label="Copy Team ID"
                    >
                      {copiedField === 'Team ID' ? (
                        <Check className="w-4 h-4 text-emerald-500" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B17] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Invite Code</div>
                      <div className="text-xs font-mono font-semibold text-[#E11D8F] dark:text-[#F472B6] truncate">
                        {activeTeam.inviteCode}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText('Invite Code', activeTeam.inviteCode)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                      aria-label="Copy Invite Code"
                    >
                      {copiedField === 'Invite Code' ? (
                        <Check className="w-4 h-4 text-emerald-500" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Roster */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Verified Team Roster ({activeTeam.memberUids.length}/20)
                    </span>
                    {activeTeam.ownerId !== user.uid && (
                      <button
                        type="button"
                        onClick={() => void handleLeaveTeam()}
                        className="text-xs text-slate-500 hover:text-[#E11D8F]"
                      >
                        Leave Team
                      </button>
                    )}
                  </div>

                  <div className="divide-y divide-slate-200 dark:divide-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-800">
                    {members.length === 0 ? (
                      <div className="p-3 text-xs text-slate-500">Loading verified roster...</div>
                    ) : (
                      members.map((m) => (
                        <div key={m.uid} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                          <div>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {m.callsign}
                            </span>
                            <span className="text-slate-400 mx-1.5">·</span>
                            <span className="text-slate-600 dark:text-slate-300">{m.displayName}</span>
                          </div>
                          <span className="font-mono text-[11px] text-[#2563EB] dark:text-[#38BDF8] uppercase">
                            {m.role}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Team Shared Investigation Feed */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Synchronized Team Sessions
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {teamSessions.length} synced
                  </span>
                </div>

                {teamSessions.length === 0 ? (
                  <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                    No team sessions uploaded yet. Enable auto-sync in Monitor or share an existing log from Archive.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
                    {teamSessions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onInspectSession(s.id)}
                        className="w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-[#101A33] flex items-center justify-between gap-3 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                            {s.title}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {s.location} · {s.ownerCallsign} · {s.durationSec.toFixed(1)}s
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="text-xs font-semibold text-[#E11D8F] dark:text-[#F472B6]">
                            {s.anomalyCount} events
                          </div>
                          <div className="text-[11px] text-[#2563EB] dark:text-[#38BDF8]">
                            Inspect →
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] p-8 text-center space-y-2">
              <Users className="w-7 h-7 text-[#2563EB] dark:text-[#38BDF8] mx-auto" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                No Active Investigation Team
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                Create a new team workspace or join a colleague&apos;s team using their Team ID and Invite Code to sync field recordings in real time.
              </p>
            </div>
          )}
        </div>

        {/* Right 5 Columns: Create Team / Join Team Forms */}
        <div className="lg:col-span-5 space-y-5">
          <form
            onSubmit={handleCreateTeam}
            className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] p-5 space-y-3.5"
          >
            <div className="flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#2563EB] dark:text-[#38BDF8]" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Create Investigation Team
              </h3>
            </div>
            <div>
              <label htmlFor="team-name" className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                Team Name
              </label>
              <input
                id="team-name"
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={newTeamName}
                onChange={(e) => setNewTeamName(e.target.value)}
                placeholder="Pacific Research Unit"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] px-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label htmlFor="team-region" className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                Operational Region
              </label>
              <input
                id="team-region"
                type="text"
                maxLength={80}
                value={newTeamRegion}
                onChange={(e) => setNewTeamRegion(e.target.value)}
                placeholder="New England / Northeast"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] px-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <button
              type="submit"
              disabled={creatingTeam || newTeamName.trim().length < 2}
              className="w-full min-h-[44px] rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-medium transition-colors"
            >
              {creatingTeam ? 'Creating Workspace...' : 'Create Team Workspace'}
            </button>
          </form>

          <form
            onSubmit={handleJoinTeam}
            className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] p-5 space-y-3.5"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#E11D8F] dark:text-[#F472B6]" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Join Existing Team
              </h3>
            </div>
            <div>
              <label htmlFor="join-team-id" className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                Team ID
              </label>
              <input
                id="join-team-id"
                type="text"
                required
                value={joinTeamId}
                onChange={(e) => setJoinTeamId(e.target.value)}
                placeholder="team-m4k9x2-ab12"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] px-3 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:border-[#E11D8F]"
              />
            </div>
            <div>
              <label htmlFor="join-invite-code" className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                Invite Code
              </label>
              <input
                id="join-invite-code"
                type="text"
                required
                value={joinInviteCode}
                onChange={(e) => setJoinInviteCode(e.target.value.toUpperCase())}
                placeholder="EI-7X9K2M"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] px-3 text-sm font-mono uppercase text-slate-900 dark:text-white focus:outline-none focus:border-[#E11D8F]"
              />
            </div>
            <button
              type="submit"
              disabled={joiningTeam || !joinTeamId.trim() || joinInviteCode.trim().length < 6}
              className="w-full min-h-[44px] rounded-xl bg-[#E11D8F] hover:bg-[#BE185D] disabled:opacity-50 text-white text-xs font-medium transition-colors"
            >
              {joiningTeam ? 'Verifying Invite...' : 'Join Team'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
