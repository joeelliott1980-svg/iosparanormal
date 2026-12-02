/**
 * Phase 0: Payload-First Security TDD Test Suite for firestore.rules
 * Verifies all "Dirty Dozen" adversarial payloads return PERMISSION_DENIED.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Identity Spoofing on User Profile',
    operation: 'create',
    path: '/users/user-B',
    auth: { uid: 'user-A', email_verified: true },
    payload: { uid: 'user-B', displayName: 'Spoof', callsign: 'ALPHA-1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified Email Write',
    operation: 'create',
    path: '/users/user-A',
    auth: { uid: 'user-A', email_verified: false },
    payload: { uid: 'user-A', displayName: 'Unverified', callsign: 'BETA-2' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Shadow Field Injection on Team Creation',
    operation: 'create',
    path: '/teams/team-1',
    auth: { uid: 'user-A', email_verified: true },
    payload: {
      id: 'team-1',
      name: 'Ghost Watch',
      region: 'Pacific NW',
      ownerId: 'user-A',
      inviteCode: 'EI-7741',
      memberUids: ['user-A'],
      isAdminTeam: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Self-Assigned Lead Role on Team Join',
    operation: 'create',
    path: '/teams/team-1/members/user-B',
    auth: { uid: 'user-B', email_verified: true },
    payload: {
      uid: 'user-B',
      teamId: 'team-1',
      displayName: 'Intruder',
      callsign: 'HACK-1',
      role: 'lead',
      inviteCode: 'EI-7741',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Invalid Invite Code Team Join',
    operation: 'create',
    path: '/teams/team-1/members/user-B',
    auth: { uid: 'user-B', email_verified: true },
    payload: {
      uid: 'user-B',
      teamId: 'team-1',
      displayName: 'Intruder',
      callsign: 'HACK-2',
      role: 'investigator',
      inviteCode: 'WRONG-99',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Non-Atomic Team MemberUid Escalation',
    operation: 'update',
    path: '/teams/team-1',
    auth: { uid: 'user-B', email_verified: true },
    payload: { memberUids: ['user-A', 'user-B'] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'ID Poisoning Attack',
    operation: 'create',
    path: '/users/user-A/sessions/invalid$id..poison',
    auth: { uid: 'user-A', email_verified: true },
    payload: { id: 'invalid$id..poison', ownerId: 'user-A' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Backdated Timestamp Spoofing',
    operation: 'create',
    path: '/users/user-A/sessions/sess-1',
    auth: { uid: 'user-A', email_verified: true },
    payload: { id: 'sess-1', ownerId: 'user-A', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Immutable Owner Tampering',
    operation: 'update',
    path: '/teams/team-1/sessions/sess-1',
    auth: { uid: 'user-A', email_verified: true },
    payload: { ownerId: 'user-B' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Volumetric Array Overflow',
    operation: 'create',
    path: '/users/user-A/sessions/sess-overflow',
    auth: { uid: 'user-A', email_verified: true },
    payload: { id: 'sess-overflow', ownerId: 'user-A', summaryPoints: new Array(500).fill({}) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value Poisoning on Allowed Update Field',
    operation: 'update',
    path: '/teams/team-1/sessions/sess-1',
    auth: { uid: 'user-A', email_verified: true },
    payload: { notesSummary: 'x'.repeat(2500) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket Team Session Scraping',
    operation: 'list',
    path: '/teams/team-1/sessions',
    auth: { uid: 'user-C', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];
