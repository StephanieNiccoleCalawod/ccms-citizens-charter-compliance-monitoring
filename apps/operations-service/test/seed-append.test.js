import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createTestDatabase } from 'ccms-shared/testing';
import { fixtureInputs, fixtureCore, OPTIONS } from './seed-fixtures.js';
import { buildPlan } from '../src/modules/seed/planner.js';
import { loadBusyStaff, loadTakenTracking, inputsDigest } from '../src/modules/seed/inputs.js';
import { assertAppendWindow, storedDigest, writeRun } from '../src/modules/seed/writer.js';
import { enrichmentDigest, planNameUpdates, planRatings, removeRatingsRun, writeNameUpdates, writeRatings } from '../src/modules/seed/enrichment.js';
import { afterSync } from '../src/lib/after-sync.js';
import { entities } from '../src/lib/entities/index.js';
import { parseArgs } from '../scripts/seed-transactions.js';
import { Tt1SeedAppend1796700000000 } from '../migrations/1796700000000-Tt1SeedAppend.js';
import { parseEnrichmentArgs } from '../scripts/seed-enrichment.js';

const args = ['--append', '--from=2026-11-13', '--to=2026-12-03', '--as-of=2026-12-04', '--seed=cccms-seed-batch2-12042026', '--volume=220'];
const options = parseArgs(args);
function appendInputs() {
  const input = fixtureInputs();
  const names = { 'Mark Aribon': 'Mark Ribbon', 'Ednalyn Bataller': 'Renalyn Beta', 'John Robert Isip': 'Robbie Think', 'Ma.Eugenia Halili': 'Eugene Halina', 'Geronimo Cuadra': 'Gero Bongabong', 'Klaribel Domingo': 'Maribel Mango', 'Jean-Paul De Guzman': 'Johnny Lion', 'Rosalinda Madelo': 'Gehlee Bernardo', 'Hernando Liberato': 'JP Dela Cruz', 'Meryl Gonzalbo': 'Mary Gonzales', 'Cherryln Esparagoza': 'Cherie Zaragosa', 'Berna Bulawit': 'Bernadette Song', 'Alma C. Fernandez': 'Alma Fernadez', 'Melanie Bactasa': 'Leni Basa' };
  for (const accounts of input.accounts.values()) for (const a of accounts) a.name = names[a.name] ?? a.name;
  for (const days of input.calendar.values()) for (let d = 12; d <= 34; d++) {
    const date = new Date(Date.UTC(2026, 10, d)).toISOString().slice(0, 10);
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (dow >= 2 && dow <= 6) days.set(date, [{ open: 480, close: dow === 6 ? 1020 : 1140 }]);
  }
  input.busyStaff = new Set([...input.accounts.values()].flat().map((a) => a.id));
  return input;
}

describe('Append safety', () => {
  it('requires explicit append planning inputs and validates modes/counts/UUIDs', () => {
    for (const key of ['from', 'to', 'as-of', 'seed', 'volume']) assert.throws(() => parseArgs(args.filter((a) => !a.startsWith(`--${key}=`))), new RegExp(key));
    for (const extra of ['--remove', '--verify', '--open=9', '--open=-1', '--remove-run=no']) assert.throws(() => parseArgs([...args, extra]));
    assert.equal(options.openTarget, 0);
    assert.throws(() => parseArgs(['--run=no', '--verify']), /UUID/);
    assert.equal(parseEnrichmentArgs(['--task=ratings', `--source-run=${randomUUID()}`, '--at=2026-12-04T04:00:00Z']).dryRun, true);
    assert.throws(() => parseEnrichmentArgs(['--task=ratings', '--source-run=bad', '--at=2026-12-04T04:00:00Z']), /UUID/);
  });
  it('keeps the exact original v3 fixture digest', async () => {
    assert.equal((await buildPlan({ inputs: fixtureInputs(), options: OPTIONS, core: fixtureCore() })).digest, '344c08cf5cb1f7ea155e67c022e54c8208943b2b9215b0ced0db1eff27622c1d');
  });
  it('meets append lateness bounds when long standards cannot finish late before the cutoff', async () => {
    const inputs = appendInputs();
    inputs.catalogue.standards.forEach((standard, index) => {
      if (index % 2 === 0) Object.assign(standard, { duration_days: 20, duration_hours: 0, duration_minutes: 0 });
    });
    const plan = await buildPlan({ inputs, options: { ...options, from: '2026-11-12', seed: 'cutoff-regression-0' }, core: fixtureCore() });
    assert.equal(plan.completed.length, 220);
    assert.ok(plan.diagnostics.late.count >= 33 && plan.diagnostics.late.count <= 39);
    assert.ok(plan.completed.every((row) => new Date(row.ended_at) < new Date('2026-12-04T00:00:00+08:00')));
  });
  it('plans zero open rows with all staff busy and skips taken sequences', async () => {
    const inputs = appendInputs();
    const first = await buildPlan({ inputs, options, core: fixtureCore() });
    const tracking = first.completed[0].tracking_no.split('-');
    inputs.takenTracking = [{ office: tracking[1], ymd: tracking[2], last: 9500 }];
    const second = await buildPlan({ inputs, options, core: fixtureCore() });
    assert.equal(second.open.length, 0);
    assert.equal(second.diagnostics.assignment.fallback_rows, 0);
    assert.equal(second.diagnostics.taken_tracking_days, 1);
    assert.ok(second.completed.filter((t) => t.tracking_no.startsWith(`PUP-${tracking[1]}-${tracking[2]}-`)).every((t) => Number(t.tracking_no.slice(-4)) > 9500));
    assert.ok(second.diagnostics.late.count >= 33 && second.diagnostics.late.count <= 39);
    assert.ok(second.diagnostics.patterns.unusual_cases >= 1 && second.diagnostics.patterns.unusual_cases <= 2);
    assert.notEqual(inputsDigest(inputs), inputsDigest({ ...inputs, takenTracking: [] }));
  });
});

describe('Append and enrichment database regression', () => {
  let db; let ds; let v3; let append;
  const operator = { id: randomUUID(), role: 'super_admin' }; const backups = { operations: 'local', oversight: 'local' };
  before(async () => {
    db = await createTestDatabase({ entities, afterSync }); ds = db.dataSource;
    v3 = await buildPlan({ inputs: fixtureInputs(), options: OPTIONS, core: fixtureCore() });
    append = await buildPlan({ inputs: appendInputs(), options, core: fixtureCore() });
  });
  after(async () => db?.drop());
  beforeEach(async () => {
    for (const t of ['seeded_ratings', 'seed_enrichment_runs', 'service_ratings', 'analytics_outbox', 'audit_outbox', 'seeded_transactions', 'seed_runs', 'transactions']) await ds.query(`DELETE FROM ${t}`);
  });
  const write = (mode, plan, opts) => writeRun(ds, { mode, plan, options: opts, operator, backups });
  it('appends without changing any Batch 1 row, detects overlap under lock, and removes only Batch 2', async () => {
    const batch1 = await write('IMPORT', v3, OPTIONS);
    const before = await storedDigest(ds, { run: batch1.runId });
    await assert.rejects(write('APPEND', append, { ...options, baselineRun: batch1.runId, baselineDigest: '0'.repeat(64) }), /Batch 1 digest changed/);
    await assert.rejects(write('APPEND', append, { ...options, expectedPlan: '0'.repeat(64) }), /Plan digest changed/);
    const physicalBefore = (await ds.query('SELECT md5(jsonb_agg(to_jsonb(t) ORDER BY transaction_id)::text) AS digest FROM transactions t'))[0].digest;
    const clash = { ...append, completed: append.completed.map((r, i) => i ? r : { ...r, tracking_no: v3.completed[0].tracking_no }) };
    await assert.rejects(write('APPEND', clash, options), /already used/);
    assert.equal((await storedDigest(ds)).rows, before.rows);
    const batch2 = await write('APPEND', append, options);
    await assert.rejects(new Tt1SeedAppend1796700000000().down(ds), /history/);
    assert.equal(batch2.counts.removed, 0);
    assert.deepEqual(await storedDigest(ds, { run: batch1.runId }), before);
    const physicalAfter = (await ds.query('SELECT md5(jsonb_agg(to_jsonb(t) ORDER BY t.transaction_id)::text) AS digest FROM transactions t JOIN seeded_transactions s USING(transaction_id) WHERE s.run_id=$1', [batch1.runId]))[0].digest;
    assert.equal(physicalAfter, physicalBefore);
    const runs = (await ds.query('SELECT count(*)::int n FROM seed_runs'))[0].n;
    await assert.rejects(write('APPEND', append, options), /after/);
    assert.equal((await ds.query('SELECT count(*)::int n FROM seed_runs'))[0].n, runs);
    assert.ok((await loadBusyStaff(ds, { includeSeeded: true })).size > 0);
    assert.equal((await loadBusyStaff(ds)).size, 0);
    assert.ok((await loadTakenTracking(ds, options.from, options.to)).length > 0);
    const removal = await write('REMOVE_RUN', null, { removeRun: batch2.runId });
    assert.deepEqual(await storedDigest(ds, { run: batch1.runId }), before);
    assert.equal((await storedDigest(ds, { run: batch2.runId })).rows, 0);
    const retry = await write('REMOVE_RUN', null, { removeRun: batch2.runId });
    assert.equal(retry.counts.retry_purge, true);
    assert.equal(retry.runId, removal.runId, 'purge retry references the original removal audit, never a phantom run');
    await assert.rejects(assertAppendWindow(ds, '2026-11-01'), /after/);
  });
  it('seeds Batch 1 ratings in a separate run and removes them without deleting transactions', async () => {
    const batch1 = await write('IMPORT', v3, OPTIONS);
    const tx = await ds.query('SELECT t.* FROM transactions t JOIN seeded_transactions s USING(transaction_id) WHERE s.run_id=$1', [batch1.runId]);
    const rows = planRatings(tx, { seed: 'ratings-test', now: '2026-12-04T04:00:00Z' });
    const before = await storedDigest(ds, { run: batch1.runId });
    const ratingRun = await writeRatings(ds, { sourceRun: batch1.runId, rows, expectedDigest: enrichmentDigest(rows), operator, backups });
    assert.equal(ratingRun.counts.codes, 1000);
    assert.equal(ratingRun.counts.rated, 400);
    assert.ok(ratingRun.counts.services['PUP-ADMREG-ACC-003'].rated >= 10);
    assert.ok(ratingRun.counts.services['PUP-ADMREG-ACC-003'].average < 3);
    assert.deepEqual(await storedDigest(ds, { run: batch1.runId }), before);
    const batch2 = await write('APPEND', append, options);
    const tx2 = await ds.query('SELECT t.* FROM transactions t JOIN seeded_transactions s USING(transaction_id) WHERE s.run_id=$1', [batch2.runId]);
    const rows2 = planRatings(tx2, { seed: 'ratings-test', now: '2026-12-04T04:00:00Z' });
    await writeRatings(ds, { sourceRun: batch2.runId, rows: rows2, expectedDigest: enrichmentDigest(rows2), operator, backups });
    await write('REMOVE_RUN', null, { removeRun: batch2.runId });
    assert.equal((await ds.query('SELECT count(*)::int n FROM service_ratings'))[0].n, 1000);
    assert.deepEqual(await storedDigest(ds, { run: batch1.runId }), before);
    await removeRatingsRun(ds, { runId: ratingRun.runId, operator, backups });
    assert.deepEqual(await storedDigest(ds, { run: batch1.runId }), before);
    await writeRatings(ds, { sourceRun: batch1.runId, rows, expectedDigest: enrichmentDigest(rows), operator, backups });
    const removed = await write('REMOVE', null, {});
    assert.equal(removed.counts.removed_ratings, 1000);
  });
  it('separately audits D5, preserving business digest and refusing stale name inputs', async () => {
    const batch1 = await write('IMPORT', v3, OPTIONS);
    const tx = await ds.query('SELECT * FROM transactions');
    const names = planNameUpdates(tx, appendInputs().accounts);
    assert.ok(names.length > 0);
    const before = await storedDigest(ds, { run: batch1.runId });
    const options = { sourceRun: batch1.runId, rows: names, expectedDigest: enrichmentDigest(names), operator, backups };
    const run = await writeNameUpdates(ds, options);
    assert.equal(run.changed, names.length);
    assert.notEqual(run.before_names_digest, run.after_names_digest);
    assert.deepEqual(await storedDigest(ds, { run: batch1.runId }), before);
    await assert.rejects(writeNameUpdates(ds, options), /changed/);
    assert.equal((await ds.query("SELECT count(*)::int n FROM seed_enrichment_runs WHERE kind='NAMES'"))[0].n, 1);
  });
});

export { appendInputs };
