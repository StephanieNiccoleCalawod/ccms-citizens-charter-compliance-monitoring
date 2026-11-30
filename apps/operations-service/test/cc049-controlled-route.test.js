import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { GET } from '../src/app/api/jobs/acknowledgement-emails/controlled/route.js';
import { runAcknowledgementJob } from '../src/modules/transaction/acknowledgement.js';

it('controlled endpoint requires cron authentication and exactly one valid target', async () => {
  const prior = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'controlled-test-only';
  try {
    const base = 'https://test.invalid/api/jobs/acknowledgement-emails/controlled';
    const denied = await GET(new Request(base));
    assert.equal(denied.status, 401);
    for (const query of ['', '?transaction_id=', '?transaction_id=bad', '?transaction_id=00000000-0000-4000-8000-000000000001&transaction_id=00000000-0000-4000-8000-000000000002']) {
      const response = await GET(new Request(base + query, { headers: { Authorization: 'Bearer controlled-test-only' } }));
      assert.equal(response.status, 400);
    }
  } finally {
    if (prior === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prior;
  }
});

it('restricted worker binds one transaction, never sweeps other rows, and does not fall back when absent', async () => {
  const transactionId = '00000000-0000-4000-8000-000000000001';
  const queries = [];
  const result = await runAcknowledgementJob({
    transactionId,
    dataSource: { async query(sql, params) { queries.push({ sql, params }); return []; } },
    transport: { configured: true, async send() { assert.fail('missing target must never send'); } },
  });
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /AND transaction_id = \$3/);
  assert.equal(queries[0].params[2], transactionId);
  assert.equal(result.checked, 0);
  assert.equal(result.sent, 0);
});
