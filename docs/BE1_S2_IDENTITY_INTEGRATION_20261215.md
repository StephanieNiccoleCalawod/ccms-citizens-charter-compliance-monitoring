# S2 Identity and Operations integration — December 15, 2026

This change reconciles BE2 commit fcef9201015254fe2d37cd7fb314f7703fbf134c with the BE1 working branch. It supersedes the earlier BE1 endpoint's treatment of login throttling as account locking.

## Contract and enforcement

- Identity uses its Account repository to answer GET /api/internal/accounts/:id/authorization. A service key is required; a user token alone is refused.
- An active account returns only active, role, office_id and changed_at. Unknown, malformed and deactivated accounts return { active: false }. Responses use Cache-Control: no-store.
- Operations retains its existing fresh authorization check on transaction-related writes. It compares the current role and office against the verified token, returns 403 for changed access or deactivation, and returns 503 when Identity cannot supply a valid answer.
- There is no cross-request authorization cache. Sign-in rate-limit entries do not deactivate accounts or revoke authorization for existing sessions.
- Route params remain awaited for the installed Next.js contract.

## Verification

Both developers' Identity tests are retained. Additional regressions cover a saturated sign-in limiter and the real Operations client calling the Identity route, including changed role/office, deactivation, unknown accounts and service-key rejection. Monorepo CI is the verification gate for the resulting merge commit.

## Limits and rollout

The Identity Account model has no separate administrative lock field. Linked Clerk accounts are now checked with a read-only provider lookup on every authorization request. Banned, locked or missing provider accounts return active: false; provider errors, invalid replies or missing configuration return 503. No provider status cache is used. The lookup has a one-second timeout within the Operations authorization client's four-second budget. Password-only accounts retain their local account checks. changed_at describes the local account row, not provider changes.

The requested 300-second token lifetime remains a separate hosted setting. Its maximum remaining token window must not be described as immediate revocation.

BE2's migration header notes are preserved. This integration does not execute migrations or update the deployment branch. Hosted rollout and migration rehearsal remain separate from these source changes.

Provider lock tests also cover changes between successive checks, malformed replies, timeout, 401/429/500, missing configuration and issuer mismatch. Live bans were not injected into real provider accounts.
