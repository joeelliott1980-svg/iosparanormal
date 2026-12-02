# Elliott Intelligence — AetherField Security Specification

## 1. Data Invariants
1. **PII & Profile Isolation**: `users/{userId}`, `users/{userId}/memberships/{teamId}`, and `users/{userId}/sessions/{sessionId}` are strictly readable and writable only by `request.auth.uid == userId` with verified email (`request.auth.token.email_verified == true`).
2. **Master Gate Team Authority**: Access to `teams/{teamId}/sessions/{sessionId}` and `teams/{teamId}/sessions/{sessionId}/notes/{noteId}` on single-document operations (`get`, `create`, `update`, `delete`) strictly verifies membership in `teams/{teamId}/members/{request.auth.uid}` via `exists()`.
3. **Invite-Gated Membership Creation**: Non-owners can only create `teams/{teamId}/members/{request.auth.uid}` with `role == 'investigator'` when `incoming().inviteCode == get(teams/{teamId}).data.inviteCode`, preventing self-assigned `'lead'` privileges or unauthorized team entry.
4. **Atomic Team Join**: Updating `teams/{teamId}.memberUids` by a joining member requires `existsAfter(/databases/$(database)/documents/teams/$(teamId)/members/$(request.auth.uid))`, ensuring roster and list-index parity.
5. **Immutable Ownership & Temporal Integrity**: `ownerId`, `authorId`, `uid`, `teamId`, and `createdAt` cannot be modified after creation. All server timestamps (`createdAt`, `updatedAt`, `joinedAt`) must equal `request.time`.
6. **Bounded Volumetric Payloads**: Every string enforces explicit `.size()` bounds; every array (`memberUids <= 20`, `authorizedUids <= 20`, `summaryPoints <= 180`, `anomalies <= 60`) enforces strict max length and element validation.
7. **Secure List Queries**: No `allow list` block performs `get()` or `exists()` lookups; all list rules evaluate `resource.data` directly against `request.auth.uid`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)

1. **Identity Spoofing on User Profile**: Authenticated user `user-A` attempts to create `/users/user-B` with `uid: "user-B"`.
2. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to create `/users/user-A`.
3. **Shadow Field Injection on Team Creation**: User creates `/teams/team-1` with an extra ghost field `isAdminTeam: true`.
4. **Self-Assigned Lead Role on Team Join**: Non-owner user attempts to create `/teams/team-1/members/user-B` with `role: "lead"`.
5. **Invalid Invite Code Team Join**: Non-owner user attempts to create `/teams/team-1/members/user-B` with wrong `inviteCode: "WRONG-00"`.
6. **Non-Atomic Team MemberUid Escalation**: Non-member updates `/teams/team-1` adding their UID to `memberUids` without creating `/teams/team-1/members/{uid}` in the same batch.
7. **ID Poisoning Attack**: User attempts to create a session with a 200-character or special-character document ID (`../admin$hack`).
8. **Backdated Timestamp Spoofing**: User creates `/users/user-A/sessions/sess-1` with a client-fabricated `createdAt` timestamp instead of `serverTimestamp()`.
9. **Immutable Owner Tampering**: Session owner attempts to update `/teams/team-1/sessions/sess-1` and change `ownerId` to another UID.
10. **Volumetric Array Overflow (Denial of Wallet)**: User creates a session with 500 items in `summaryPoints` (exceeds max 180) or 30 items in `authorizedUids` (exceeds max 20).
11. **Value Poisoning on Allowed Update Field**: Team member updates `/teams/team-1/sessions/sess-1` modifying allowed key `notesSummary`, but supplies a boolean `true` or a 2,500-character string.
12. **Blanket Team Session Scraping**: Non-member `user-C` attempts to `list` `/teams/team-1/sessions` or `get` `/teams/team-1/sessions/sess-1`.
