// DEF-10 B: the read-only count of old 6-character references (real complaints only, seeded ones left out). Counts only; no reference in the output.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { setupTestEnv } from './helpers.js';

let env;
before(async () => { env = await setupTestEnv(); });
after(async () => { await env?.teardown(); });

const add = (ref, status, email, { seeded = false } = {}) => {
  const id = randomUUID();
  const resolved = status === 'RESOLVED';
  return env.ds.query(`INSERT INTO complaints (complaint_id, reference, office_id, category, description, status, complainant_email, acknowledged_at, resolved_at, reply)
    VALUES ($1, $2, gen_random_uuid(), 'OTHER', 'x', $3, $4, ${status === 'RECEIVED' ? 'NULL' : 'now()'}, ${resolved ? 'now()' : 'NULL'}, ${resolved ? "'ok'" : 'NULL'})`, [id, ref, status, email])
    .then(async () => {
      if (!seeded) return;
      const run = randomUUID();
      await env.ds.query("INSERT INTO seed_enrichment_runs (run_id, source_run_id, operator_id, kind, plan_digest, counts) VALUES ($1, $1, $1, 'complaints', 'x', '{}'::jsonb) ON CONFLICT DO NOTHING", [run]);
      await env.ds.query('INSERT INTO seeded_complaints (complaint_id, run_id) VALUES ($1, $2)', [id, run]);
    });
};

describe('legacy complaint count', () => {
  it('counts real complaints with an old reference, open and resolved, and prints no reference', async () => {
    await add('CMP-20261101-ABCDEF', 'RECEIVED', 'a@example.com');
    await add('CMP-20261102-ABCDEG', 'ACKNOWLEDGED', null);
    await add('CMP-20261103-ABCDEH', 'RESOLVED', 'b@example.com');
    await add('CMP-20261104-ABCDEJ', 'RECEIVED', 'c@example.com', { seeded: true }); // seeded: not counted
    await add('CMP-20261207-ABCD-EFGH-JKMN-PQRS', 'RECEIVED', 'd@example.com'); // new format: counted as real, not as old
    const out = execFileSync(process.execPath, ['scripts/legacy-complaint-count.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, DATABASE_ADMIN_URL: env.url }, encoding: 'utf8' });
    const counts = JSON.parse(out);
    assert.equal(counts.real_complaints, 4);
    assert.equal(counts.legacy_total, 3);
    assert.equal(counts.legacy_open, 2);
    assert.equal(counts.legacy_resolved, 1);
    assert.equal(counts.legacy_open_with_email, 1);
    assert.ok(!out.includes('CMP-') && !out.includes('@example.com'));
  });
});
