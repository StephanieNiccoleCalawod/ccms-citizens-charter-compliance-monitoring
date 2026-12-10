import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createTestDatabase } from 'ccms-shared/testing';
import { ReportPreview } from '../src/lib/entities/index.js';
import { loadPreview, storePreview } from '../src/modules/reports/preview-store.js';

let testDb;
before(async () => { testDb = await createTestDatabase({ entities: [ReportPreview] }); });
after(async () => { await testDb?.drop(); });

test('large previews remain server-side and are restricted to their owner and expiration', async () => {
  const db = testDb.dataSource;
  const owner = { id: randomUUID() }, other = { id: randomUUID() };
  const report = { figures: { detail_records: Array.from({ length: 1000 }, (_, i) => ({ tracking_no: `REF-${i}` })) } };
  const token = await storePreview(db, owner, report);
  assert.equal(token.length, 43);
  const [row] = await db.query('SELECT token_hash FROM report_previews');
  assert.notEqual(row.token_hash, token);
  assert.deepEqual(await loadPreview(db, owner, token), report);
  await assert.rejects(() => loadPreview(db, other, token));
  await assert.rejects(() => loadPreview(db, owner, `${token}x`));
  await db.query("UPDATE report_previews SET expires_at = now() - interval '1 second'");
  await assert.rejects(() => loadPreview(db, owner, token));
});
