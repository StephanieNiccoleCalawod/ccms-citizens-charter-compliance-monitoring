import { Errors } from 'ccms-shared';
import { hashToken } from './tokens.js';
import { limitsFor } from './session-policy.js';

// S8-33 (BE) for Clerk sign-in, used only when SESSION_POLICY_ENABLED=true. No schema change, the same idea as the password path
// (session-limits.js): one row of refresh_tokens stands for one Clerk session (the `sid` claim of the verified Clerk token).
//  - ABSOLUTE limit: the row expires at the first exchange of that session + the role's absolute limit, and is never extended.
//  - IDLE limit: created_at is the last exchange. An exchange that comes after more than the role's idle limit is refused.
//  - A refused session is marked revoked, so the same Clerk session stays refused until the person signs in to Clerk again (a new `sid`).
// The row key starts with "clerk-session:", which the sha-256 hex of any value a browser can send never does, so these rows can never
// be used as a password refresh token. The browser must exchange only when the person is active; a timer that exchanges by itself
// counts as activity (front-end work, the same as for the password path).

export const CLERK_SESSION_PREFIX = 'clerk-session:';
export const clerkSessionKey = (issuer, sessionId) => `${CLERK_SESSION_PREFIX}${hashToken(`${issuer}|${sessionId}`)}`;

const ended = (message, code) => Errors.unauthorized(message, code);

/** Throws 401 SESSION_TIME_LIMIT | SESSION_IDLE_TIMEOUT | SESSION_ENDED, or records this exchange as activity. */
export async function applyClerkSessionLimits(db, account, identity) {
  if (!identity.sessionId) return;
  const key = clerkSessionKey(identity.issuer, identity.sessionId);
  const { idleMinutes, absoluteMinutes } = limitsFor(account.roleKey);
  // The refusal is thrown after the transaction commits, so marking the session as revoked is kept.
  const refused = await db.transaction(async (manager) => {
    // One lock per Clerk session, so two exchanges of the same session at the same moment cannot both create the row.
    await manager.query('SELECT pg_advisory_xact_lock(43436, hashtext($1))', [key]);
    const [row] = await manager.query('SELECT account_id, created_at, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE', [key]);
    const now = Date.now();
    if (!row) {
      await manager.query('INSERT INTO refresh_tokens (token_hash, account_id, expires_at) VALUES ($1, $2, $3)', [key, account.accountId, new Date(now + absoluteMinutes * 60_000)]);
      return null;
    }
    const stop = async (code, message) => {
      await manager.query('UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE token_hash = $1', [key]);
      return { code, message };
    };
    if (row.revoked_at) return stop('SESSION_ENDED', 'Your session has ended. Please sign in again.');
    if (new Date(row.expires_at).getTime() <= now) return stop('SESSION_TIME_LIMIT', 'Your session reached its time limit. Please sign in again.');
    if (now - new Date(row.created_at).getTime() > idleMinutes * 60_000) return stop('SESSION_IDLE_TIMEOUT', 'You were signed out because of inactivity. Please sign in again.');
    await manager.query('UPDATE refresh_tokens SET created_at = now() WHERE token_hash = $1', [key]);
    return null;
  });
  if (refused) throw ended(refused.message, refused.code);
}
