import { Errors, createDbStore, createRateLimiter } from 'ccms-shared';
import { getDb } from '../../lib/data-source.js';
import { composeRecoveryEmail, getComplaintTransport, hashOf } from './emails.js';

// DEF-10 D: "Send my reference number again". The citizen types an email. The ANSWER IS ALWAYS THE SAME, whether or not complaints exist
// for that address; the lookup and the send run in the background, so neither the body nor the response time says whether there was a
// match. The email goes only to the address stored on the complaint (the typed address equals it, or nothing is sent), listing the
// most recent references as secure links. Limits: per client address (limitRequest, kind "recover") and a per-address cooldown here.
export const RECOVERY_MESSAGE = 'If any complaints were filed with this email, we have sent the reference numbers.';
export const RECOVERY_MAX_REFERENCES = 5;
const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result);
const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

let cooldown = null;
const cooldownLimiter = () => (cooldown ??= createRateLimiter({ store: createDbStore(getDb) }));
export const setRecoveryCooldown = (value) => { cooldown = value; };

const cooldownOf = (env) => ({
  limit: Number(env.COMPLAINT_RECOVER_PER_EMAIL) > 0 ? Number(env.COMPLAINT_RECOVER_PER_EMAIL) : 3,
  windowMs: (Number(env.COMPLAINT_RECOVER_EMAIL_WINDOW_SECONDS) > 0 ? Number(env.COMPLAINT_RECOVER_EMAIL_WINDOW_SECONDS) : 3600) * 1000,
});

/** The typed address, trimmed and lower-cased. A malformed one is the same 400 whatever the database holds. */
export function validateRecoveryEmail(body) {
  const raw = typeof body?.email === 'string' ? body.email.trim() : '';
  if (!raw || raw.length > 254 || !EMAIL_RE.test(raw)) throw Errors.validation('Enter a valid email.', { email: 'Enter a valid email.' });
  return raw.toLowerCase();
}

/**
 * The background part. Returns what happened for tests ('SENT', 'NO_MATCH', 'COOLDOWN', 'FAILED'); the caller never shows it to the citizen.
 * Never throws.
 */
export async function recoverReferences(db, email, { transport = getComplaintTransport(), env = process.env, now = new Date() } = {}) {
  try {
    const address = hashOf(email);
    const allowed = await cooldownLimiter().check(`complaints:recover-email:${address}`, cooldownOf(env));
    if (!allowed.allowed) return 'COOLDOWN';
    const found = rowsOf(await db.query(
      `SELECT reference FROM complaints WHERE lower(complainant_email) = $1 ORDER BY created_at DESC, complaint_id LIMIT ${RECOVERY_MAX_REFERENCES}`, [email]));
    if (!found.length) return 'NO_MATCH';
    if (!transport.configured) return 'FAILED';
    const { subject, text } = composeRecoveryEmail(found, env);
    // One key per address and hour: a repeated request in the same hour for the same list is one email at the provider.
    const key = `recover:${address.slice(0, 40)}:${Math.floor(now.getTime() / 3_600_000)}`;
    await transport.send({ to: email, subject, text, idempotencyKey: key });
    return 'SENT';
  } catch (err) {
    console.warn(`Reference recovery email not sent (${String(err?.code ?? 'ERROR').slice(0, 40)}).`);
    return 'FAILED';
  }
}
