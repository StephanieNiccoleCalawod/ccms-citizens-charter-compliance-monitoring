import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { createTestDatabase } from 'ccms-shared/testing';
import { entities } from '../src/lib/entities/index.js';
import { afterSync } from '../src/lib/after-sync.js';
import { COMPLAINT_CATEGORIES, COMPLAINT_OFFICES, planComplaints, removeComplaintsRun, writeComplaints } from '../src/modules/complaints/seed.js';
import { fixtureCore, fixtureInputs, OPTIONS } from '../../operations-service/test/seed-fixtures.js';
import { buildPlan } from '../../operations-service/src/modules/seed/planner.js';
import { enrichmentDigest } from '../../operations-service/src/modules/seed/enrichment.js';

describe('Complaint enrichment ownership and schedule', () => {
  let db; let ds; let plan; let input; let tx;
  const operator = { id: randomUUID(), role: 'super_admin' }; const batch1 = randomUUID(); const batch2 = randomUUID();
  const now = '2026-12-04T04:00:00Z';
  before(async () => {
    db = await createTestDatabase({ entities, afterSync }); ds = db.dataSource;
    input = fixtureInputs();
    tx = (await buildPlan({ inputs: input, options: OPTIONS, core: fixtureCore() })).completed.map((t) => ({ ...t, run_id: batch1 }));
    for (const days of input.calendar.values()) for (let d = 12; d <= 34; d++) {
      const date = new Date(Date.UTC(2026, 10, d)).toISOString().slice(0, 10); const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
      if (dow >= 2 && dow <= 6) days.set(date, [{ open: 480, close: dow === 6 ? 1020 : 1140 }]);
    }
    const offices = Object.fromEntries(input.catalogue.offices.map((o) => [o.office_code.slice(4), o.office_id]));
    const heads = Object.fromEntries(Object.entries(offices).map(([key, id]) => [key, input.accounts.get(id).find((a) => a.role === 'office_head').id]));
    input = { transactions: tx, offices, heads, calendar: input.calendar, core: fixtureCore(), now, batch1, batch2 };
    plan = await planComplaints(input);
  });
  after(async () => db?.drop());
  it('honors all counts, anonymity, real delayed links, due dates and age/status rules', () => {
    assert.equal(plan.rows.length, 24);
    const count = (key) => plan.rows.reduce((a, r) => (a[r[key]] = (a[r[key]] ?? 0) + 1, a), {});
    assert.deepEqual(count('category'), COMPLAINT_CATEGORIES);
    const offices = Object.fromEntries(Object.entries(COMPLAINT_OFFICES).filter(([, n]) => n).map(([key, n]) => [input.offices[key], n]));
    assert.deepEqual(count('office_id'), offices);
    assert.deepEqual(count('status'), { RESOLVED: 20, ACKNOWLEDGED: 2, RECEIVED: 2 });
    assert.equal(plan.rows.filter((r) => r.status === 'RECEIVED' && r.due_at < now).length, 1);
    assert.equal(plan.rows.filter((r) => r.resolved_at > r.due_at).length, 4);
    for (const r of plan.rows.filter((r) => r.category === 'DELAYED_SERVICE')) {
      const t = tx.find((t) => t.tracking_no === r.tracking_no); assert.equal(t.is_compliant, false); assert.equal(t.office_id, r.office_id);
      assert.ok(r.created_at > t.ended_at);
    }
  });
  it('refuses contradictory complaint age/month counts instead of modifying targets', async () => {
    await assert.rejects(planComplaints({ ...input, now: '2026-12-29T04:00:00Z' }), /age\/month conflict/);
  });
  it('owns unlinked complaints by the recorded Batch 2 start while retaining linked transaction ownership', async () => {
    const batch2From = '2026-12-01';
    const adjusted = await planComplaints({ ...input, batch2From });
    assert.ok(adjusted.rows.some((r) => !r.tracking_no && r.created_at >= '2026-11-07' && r.created_at < batch2From));
    for (const r of adjusted.rows) {
      assert.equal(r.source_run_id, r.tracking_no ? tx.find((t) => t.tracking_no === r.tracking_no).run_id : r.created_at.slice(0, 10) < batch2From ? batch1 : batch2);
    }
  });
  it('skips working days whose office hours cannot accept a complaint between 08:00 and 17:00', async () => {
    const office = input.offices.ACAD;
    const original = plan.rows.find((r) => r.office_id === office);
    const date = original.created_at.slice(0, 10);
    const calendar = new Map(input.calendar);
    calendar.set(office, new Map(input.calendar.get(office)));
    calendar.get(office).set(date, [{ open: 1080, close: 1140 }]);
    const adjusted = await planComplaints({ ...input, calendar });
    assert.equal(adjusted.rows.length, 24);
    assert.ok(adjusted.rows.every((r) => r.office_id !== office || r.created_at.slice(0, 10) !== date));
  });
  it('writes one audit per ownership run; removes only that enrichment and keeps live complaints', async () => {
    const live = randomUUID();
    await ds.query("INSERT INTO complaints(complaint_id,reference,office_id,category,description,status) VALUES($1,'CMP-20261204-ABCDEF',$2,'OTHER','Live complaint retained for scoped rollback verification.','RECEIVED')", [live, input.offices.REG]);
    const runs = await writeComplaints(ds, { rows: plan.rows, expectedDigest: enrichmentDigest(plan.rows), operator, backups: { oversight: 'local' } });
    assert.equal(runs.length, 2);
    assert.equal((await ds.query('SELECT count(*)::int n FROM audit_log'))[0].n, 2);
    assert.equal((await ds.query('SELECT count(*)::int n FROM complaints WHERE complainant_name IS NOT NULL OR complainant_email IS NOT NULL OR dedupe_key IS NOT NULL'))[0].n, 0);
    const batch2Run = runs.find((r) => r.sourceRun === batch2);
    await removeComplaintsRun(ds, { runId: batch2Run.runId, operator, backups: {} });
    assert.equal((await ds.query('SELECT count(*)::int n FROM complaints'))[0].n, 25 - batch2Run.inserted);
    assert.equal((await ds.query('SELECT count(*)::int n FROM complaints WHERE complaint_id=$1', [live]))[0].n, 1);
    assert.equal((await ds.query('SELECT count(*)::int n FROM seeded_complaints WHERE run_id=$1', [runs.find((r) => r.sourceRun === batch1).runId]))[0].n, runs.find((r) => r.sourceRun === batch1).inserted);
    await assert.rejects(writeComplaints(ds, { rows: plan.rows, expectedDigest: 'wrong', operator }), /digest/);
  });
  it('keeps provenance and complaint DELETE unavailable to runtime roles', async () => {
    for (const role of ['ccms_logs_writer', 'ccms_oversight_app']) {
      const [r] = await ds.query("SELECT has_table_privilege($1,'seeded_complaints','SELECT') AS provenance,has_table_privilege($1,'complaints','DELETE') AS delete", [role]);
      assert.equal(r.provenance, false); assert.equal(r.delete, false);
    }
  });
});
