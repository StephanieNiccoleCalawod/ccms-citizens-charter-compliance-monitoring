import { createHash, randomBytes } from 'node:crypto';
import { Errors } from 'ccms-shared';

const digest = (token) => createHash('sha256').update(token).digest('hex');
const invalid = () => Errors.validation('This preview is invalid or expired. Generate it again.');

/** The opaque token is random and only its hash is stored; report data never travels in the token. */
export async function storePreview(db, actor, report) {
  const token = randomBytes(32).toString('base64url');
  await db.query("DELETE FROM report_previews WHERE expires_at < now()");
  await db.query("INSERT INTO report_previews (token_hash, actor_id, report, expires_at) VALUES ($1, $2, $3::jsonb, now() + interval '1 hour')",
    [digest(token), actor.id, JSON.stringify(report)]);
  return token;
}

/** The same actor must present a valid, unexpired token; callers must also check current office access. */
export async function loadPreview(db, actor, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw invalid();
  const rows = await db.query('SELECT report FROM report_previews WHERE token_hash = $1 AND actor_id = $2 AND expires_at > now()', [digest(token), actor.id]);
  if (!rows[0]?.report) throw invalid();
  return rows[0].report;
}
