// Demo only. Export needs / dry-run by default. Never generates images or applies migrations.
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createDataSource, isUuid, isValidManilaDate } from 'ccms-shared';
import { entities } from '../src/lib/entities/index.js';
import { checkTargets } from './seed-transactions.js';
import { verifyOperator } from '../src/modules/seed/inputs.js';
import { createCoreClient } from '../src/modules/transaction/core-client.js';
import { storageFromEnv } from '../src/modules/receipts/storage.js';
import { needsCsv, planReceiptSeed, readReceiptManifest, receiptInventory, writeReceiptSeed } from '../src/modules/seed/receipts.js';

export function parseReceiptArgs(argv) {
  const o = { write: false };
  const allowed = new Set(['source-run','as-of','receipts-dir','export-needs','operator','confirm','baseline','expected-digest','pm-approval']);
  const seen = new Set();
  for (const arg of argv) {
    if (arg === '--write' || arg === '--dry-run') {
      if (seen.has('mode')) throw new Error('Choose --write or --dry-run once');
      seen.add('mode'); o.write = arg === '--write'; continue;
    }
    const m = /^--([a-z-]+)=(.+)$/.exec(arg);
    if (!m || !allowed.has(m[1]) || seen.has(m[1])) throw new Error(`Unknown/repeated receipt argument ${arg}`);
    seen.add(m[1]); o[m[1]] = m[2];
  }
  if (!isUuid(o['source-run']) || !isValidManilaDate(o['as-of'])) throw new Error('--source-run UUID and --as-of YYYY-MM-DD are required');
  if (o.write && (!o['receipts-dir'] || o['export-needs'])) throw new Error('--write needs --receipts-dir and cannot export needs');
  if (o['receipts-dir'] && o['export-needs']) throw new Error('Export needs before supplying the receipt manifest');
  return o;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const o = parseReceiptArgs(argv);
  const target = checkTargets({ mode: o.write ? 'import' : 'dry-run', operator: o.operator, confirm: o.confirm }, env);
  const ds = createDataSource({ url: env.DATABASE_URL, entities, synchronize: false });
  await ds.initialize();
  try {
    const core = createCoreClient();
    const q = ds.createQueryRunner(); await q.connect();
    let plan; let inventory; let manifest;
    try {
      await q.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const [{ db }] = await q.query('SELECT current_database() AS db');
      if (db !== target.where.database) throw new Error('Connected database differs from configured target');
      const common = { sourceRun: o['source-run'], asOf: o['as-of'], core };
      if (o['receipts-dir']) {
        manifest = await readReceiptManifest(o['receipts-dir'], o['as-of']);
        plan = await planReceiptSeed(q, { ...common, manifest });
        console.log(JSON.stringify({ dryRun: !o.write, summary: plan.summary, digest: plan.digest, baseline: plan.baseline }));
      } else {
        inventory = await receiptInventory(q, common);
        console.log(JSON.stringify({ dryRun: true, summary: inventory.summary, baseline: inventory.baseline, physicalDigest: inventory.physicalDigest, manifest: 'AWAITING_PM_IMAGES' }));
      }
    } finally { await q.query('ROLLBACK'); await q.release(); }
    if (o['export-needs']) await writeFile(o['export-needs'], needsCsv(inventory?.needs ?? []), { flag: 'wx' });
    if (!o.write) return;
    if (o['expected-digest'] !== plan.digest || env.SEED_APPROVED_PLAN_DIGEST !== plan.digest || o.baseline !== plan.baseline.digest || !o['pm-approval']) throw new Error('Write requires the reviewed plan digest in --expected-digest and SEED_APPROVED_PLAN_DIGEST, --baseline and --pm-approval');
    const operator = await verifyOperator(o.operator, { serviceKey: env.SERVICE_KEY });
    const storage = storageFromEnv(env);
    if (!['localhost','127.0.0.1','::1'].includes(target.where.host) && storage.kind !== 'vercel-blob') throw new Error('Hosted demo receipts must use the same private Vercel Blob store as the app');
    console.log(JSON.stringify(await writeReceiptSeed(ds, { plan, core, manifest, operator, storage,
      expectedDigest: o['expected-digest'], baselineDigest: o.baseline, pmApproval: o['pm-approval'], backups: target.backups })));
  } finally { await ds.destroy(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
