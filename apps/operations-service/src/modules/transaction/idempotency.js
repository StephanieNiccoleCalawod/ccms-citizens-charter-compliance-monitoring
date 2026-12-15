import { createHash } from 'node:crypto';
import { Errors, isUuid } from 'ccms-shared';

// Fingerprints are independent of JSON object key order; arrays retain order.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
export async function idempotentWrite(db, user, request, operation, body, execute) {
  const key = request.headers.get('idempotency-key');
  // Existing clients can roll forward; callers supplying a key receive the replay guarantee.
  if (key === null) return execute(db);
  if (!isUuid(key)) throw Errors.validation('Idempotency-Key must be a UUID');
  const fingerprint = createHash('sha256').update(JSON.stringify(canonical({ role: user.role, office_id: user.officeId ?? null, body: body ?? {} }))).digest('hex');
  return db.transaction(async (manager) => {
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${user.id}:${key}`]);
    await manager.query('DELETE FROM transaction_write_requests WHERE actor_id = $1 AND request_key = $2 AND expires_at <= now()', [user.id, key]);
    const [saved] = await manager.query('SELECT operation, fingerprint, response FROM transaction_write_requests WHERE actor_id = $1 AND request_key = $2', [user.id, key]);
    if (saved) {
      if (saved.operation !== operation || saved.fingerprint !== fingerprint) throw Errors.conflict('This request key was already used for a different transaction change.', 'IDEMPOTENCY_CONFLICT');
      return saved.response;
    }
    // The mutation, audit/outbox and replay result commit or roll back together.
    const response = await execute(manager);
    await manager.query('INSERT INTO transaction_write_requests (actor_id, request_key, operation, fingerprint, response) VALUES ($1,$2,$3,$4,$5::jsonb)', [user.id, key, operation, fingerprint, JSON.stringify(response)]);
    return response;
  });
}
