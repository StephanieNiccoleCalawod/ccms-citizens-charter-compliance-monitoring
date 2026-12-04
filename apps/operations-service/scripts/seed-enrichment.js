// Demo-only, separate enrichment runs. Read-only by default; a reviewed digest and all v3 gates are required to write.
import { pathToFileURL } from 'node:url';
import { createDataSource, describeDatabaseUrl, isUuid, toManilaDate } from 'ccms-shared';
import { entities } from '../src/lib/entities/index.js';
import { checkTargets } from './seed-transactions.js';
import { createCoreClient } from '../src/modules/transaction/core-client.js';
import { datesBetween, loadAccounts, loadCalendar, loadCatalogue, verifyOperator } from '../src/modules/seed/inputs.js';
import { storedDigest } from '../src/modules/seed/writer.js';
import { enrichmentDigest, planNameUpdates, planRatings, removeRatingsRun, summarizeRatings, writeNameUpdates, writeRatings } from '../src/modules/seed/enrichment.js';
import { COMPLAINT_OFFICES, planComplaints, removeComplaintsRun, writeComplaints } from '../../oversight-service/src/modules/complaints/seed.js';

export function parseEnrichmentArgs(argv) {
  const o = { task: null, dryRun: true, seed: 'cccms-seed-batch2-12042026' };
  const seen = new Set();
  const allowed = new Set(['task', 'source-run', 'batch1', 'batch2', 'run', 'at', 'seed', 'operator', 'confirm', 'confirm-oversight', 'expected-digest', 'baseline', 'pm-approval']);
  for (const a of argv) {
    if (a === '--write') { if (!o.dryRun) throw new Error('Repeated --write'); o.dryRun = false; continue; }
    const m = /^--([a-z-]+)=(.+)$/.exec(a); if (!m || !allowed.has(m[1]) || seen.has(m[1])) throw new Error(`Unknown/repeated argument ${a}`);
    seen.add(m[1]);
    o[m[1]] = m[2];
  }
  if (!['ratings', 'names', 'complaints', 'remove-ratings', 'remove-complaints'].includes(o.task)) throw new Error('--task must be ratings, names, complaints, remove-ratings or remove-complaints');
  for (const k of ['source-run', 'batch1', 'batch2', 'run']) if (o[k] && !isUuid(o[k])) throw new Error(`--${k} must be a UUID`);
  if (o.task.startsWith('remove-') ? !o.run : o.task === 'complaints' ? !o.batch1 || !o.batch2 : !o['source-run']) throw new Error('Source batch / enrichment run id is required');
  if (!o.at || !Number.isFinite(Date.parse(o.at)) || !/(Z|[+-]\d\d:\d\d)$/.test(o.at)) throw new Error('--at must be the fixed ISO run time with timezone');
  return o;
}

function approved(options, digest, env) {
  if (options.dryRun) return;
  if (options['expected-digest'] !== digest || !options['pm-approval'] || env.SEED_APPROVED_PLAN_DIGEST !== digest) throw new Error('Write requires matching --expected-digest, SEED_APPROVED_PLAN_DIGEST and --pm-approval reference after sending aggregates to PM');
}

async function readOnly(ds, fn) {
  const q = ds.createQueryRunner(); await q.connect();
  try { await q.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); return await fn(q); }
  finally { await q.query('ROLLBACK'); await q.release(); }
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const o = parseEnrichmentArgs(argv);
  const target = checkTargets({ mode: o.dryRun ? 'dry-run' : 'import', operator: o.operator, confirm: o.confirm }, env);
  const ds = createDataSource({ url: env.DATABASE_URL, entities, synchronize: false }); await ds.initialize();
  let oversight;
  try {
    const operator = o.dryRun ? null : await verifyOperator(o.operator, { serviceKey: env.SERVICE_KEY });
    const catalogue = o.task.startsWith('remove-') || o.task === 'ratings' ? null : await loadCatalogue({ serviceKey: env.SERVICE_KEY });
    const accounts = catalogue ? await loadAccounts(catalogue.offices.map((r) => r.office_id), { serviceKey: env.SERVICE_KEY }) : null;
    const sourceRuns = o.task === 'complaints' ? [o.batch1, o.batch2] : [o['source-run']];
    let transactions = [];
    if (!o.task.startsWith('remove-')) transactions = await readOnly(ds, async (q) => {
      for (const run of sourceRuns) {
        const [source] = await q.query("SELECT mode FROM seed_runs WHERE run_id=$1", [run]);
        if (!source || !['IMPORT', 'APPEND'].includes(source.mode)) throw new Error('Unknown source transaction batch');
      }
      const baseline = await storedDigest(q, { run: sourceRuns[0] });
      console.log('source baseline:', JSON.stringify(baseline));
      if (o.baseline !== baseline.digest) throw new Error('Supply the independently approved --baseline digest; stop on any change');
      return q.query(`SELECT t.*, s.run_id, r.rating_id FROM transactions t JOIN seeded_transactions s USING(transaction_id)
        LEFT JOIN service_ratings r USING(transaction_id) WHERE s.run_id=ANY($1::uuid[]) AND s.removed_at IS NULL ORDER BY t.tracking_no`, [sourceRuns]);
    });
    let plan;
    if (o.task === 'ratings') plan = { rows: planRatings(transactions, { seed: o.seed, now: o.at }) };
    if (o.task === 'names') plan = { rows: planNameUpdates(transactions, accounts) };
    if (o.task === 'complaints') {
      const offices = Object.fromEntries(catalogue.offices.filter((r) => r.office_code.startsWith('PUP-') && Object.hasOwn(COMPLAINT_OFFICES, r.office_code.slice(4))).map((r) => [r.office_code.slice(4), r.office_id]));
      const heads = Object.fromEntries(Object.entries(offices).map(([key, id]) => {
        // The approved roster names Alma as OSAS Head; a separate active QA head also exists today.
        const h = (accounts.get(id) ?? []).filter((a) => a.role === 'office_head' && (key !== 'OSAS' || a.name === 'Alma Fernadez'));
        if (h.length !== 1) throw new Error(`Expected exactly one approved Office Head for ${key}`);
        return [key, h[0].id];
      }));
      const core = createCoreClient(); const calendar = await loadCalendar(core, Object.values(offices), datesBetween('2026-01-05', toManilaDate(o.at)));
      const [{ period_from: batch2From }] = await ds.query('SELECT period_from::text AS period_from FROM seed_runs WHERE run_id=$1', [o.batch2]);
      if (!batch2From) throw new Error('Batch 2 has no recorded start date');
      plan = await planComplaints({ transactions, offices, heads, calendar, core, now: o.at, batch1: o.batch1, batch2: o.batch2, batch2From });
    }
    if (o.task.includes('complaints')) {
      const url = env.OVERSIGHT_DATABASE_ADMIN_URL; if (!url) throw new Error('OVERSIGHT_DATABASE_ADMIN_URL is required (owner connection)');
      const w = describeDatabaseUrl(url);
      if (!o.dryRun && (!String(env.SEED_DEMO_OVERSIGHT_DATABASES ?? '').toLowerCase().split(',').map((s) => s.trim()).includes(`${w.host}/${w.database}`.toLowerCase()) || o['confirm-oversight'] !== w.database || /-pooler\./.test(w.host))) throw new Error('Oversight owner direct URL, demo database allowlist and --confirm-oversight are required');
      oversight = createDataSource({ url, entities: [], synchronize: false }); await oversight.initialize();
    }
    if (o.task.startsWith('remove-')) {
      const database = oversight ?? ds;
      const rows = await readOnly(database, (q) => q.query('SELECT run_id,source_run_id,kind,plan_digest,counts,removed_at FROM seed_enrichment_runs WHERE run_id=$1', [o.run]));
      plan = { rows }; if (rows.length !== 1 || rows[0].removed_at || rows[0].kind !== (oversight ? 'COMPLAINTS' : 'RATINGS')) throw new Error('Unknown/removed enrichment run');
    }
    const digest = enrichmentDigest(plan.rows);
    const summary = o.task === 'ratings' ? summarizeRatings(plan.rows) : o.task === 'complaints' ? { complaints: plan.rows.length, statuses: plan.rows.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] ?? 0) + 1 }), {}) } : { rows: plan.rows.length };
    console.log('dry-run aggregates:', JSON.stringify(summary)); console.log('plan digest:', digest);
    approved(o, digest, env); if (o.dryRun) { console.log('Dry run: nothing was written.'); return; }
    const common = { sourceRun: o['source-run'], baselineDigest: o.baseline, runId: o.run, rows: plan.rows, expectedDigest: digest, operator, backups: { ...target.backups, pm_approval: o['pm-approval'] } };
    const result = o.task === 'ratings' ? await writeRatings(ds, common) : o.task === 'names' ? await writeNameUpdates(ds, common) : o.task === 'complaints' ? await writeComplaints(oversight, common) : o.task === 'remove-ratings' ? await removeRatingsRun(ds, common) : await removeComplaintsRun(oversight, common);
    console.log('committed:', JSON.stringify(result));
  } finally { if (oversight?.isInitialized) await oversight.destroy(); await ds.destroy(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
