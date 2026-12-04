import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { createMemoryStorage } from '../src/modules/receipts/storage.js';
import { readReceiptImage } from '../src/modules/receipts/receipts.js';
import { needsCsv, planReceiptSeed, readReceiptManifest, receiptInventory, writeReceiptSeed } from '../src/modules/seed/receipts.js';
import { storedDigest, writeRun } from '../src/modules/seed/writer.js';
import { SeededReceipts1796700200000 } from '../migrations/1796700200000-SeededReceipts.js';
import { parseReceiptArgs } from '../scripts/seed-receipts.js';
import { USERS, admin, insertTransaction, resetData, setupTestEnv } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU1sAAAAASUVORK5CYII=', 'base64');
const core = { standardAsOf: async () => ({ has_fee: true }) };
const backups = { operations: 'local-verified', oversight: 'local-verified' };
const asOf = '2026-12-04';
let env; let sourceRun; let otherRun; let dir; let storage; let tx;
const txHash = async () => (await env.ds.query('SELECT md5(jsonb_agg(to_jsonb(t) ORDER BY transaction_id)::text) AS digest FROM transactions t'))[0].digest;
async function makeBatch(runId, tracking) {
  await env.ds.query("INSERT INTO seed_runs(run_id,mode,algorithm_version,operator_id) VALUES ($1,'APPEND','test',$2)", [runId,USERS.adminId]);
  const t = await insertTransaction(env.ds, { tracking_no: tracking, status: 'COMPLETED', started_at: new Date('2026-10-06T09:00:00+08:00'), ended_at: new Date('2026-10-06T10:00:00+08:00') });
  await env.ds.query('INSERT INTO seeded_transactions(transaction_id,run_id,tracking_no) VALUES ($1,$2,$3)', [t.transaction_id,runId,tracking]);
  return t;
}
async function manifestFor(t = tx, number = 'DEMO-0001') {
  await writeFile(join(dir,'images',`${t.tracking_no}.png`), PNG);
  await writeFile(join(dir,'manifest.csv'), `tracking_no,file,or_number,amount,receipt_date\n${t.tracking_no},${t.tracking_no}.png,${number},150.00,2026-10-06\n`);
  return readReceiptManifest(dir,asOf);
}
const planFor = (manifest, extra = {}) => planReceiptSeed(env.ds, { sourceRun, core, asOf, manifest, ...extra });
const seed = (plan, manifest, extra = {}) => writeReceiptSeed(env.ds, { plan, manifest, core, operator: admin(), storage, backups, expectedDigest: plan.digest, baselineDigest: plan.baseline.digest, pmApproval: 'local-test-only', ...extra });
before(async () => { env = await setupTestEnv(); });
after(async () => env?.teardown());
beforeEach(async () => {
  for (const table of ['seeded_receipts','seeded_ratings','seed_enrichment_runs','seeded_transactions','seed_runs']) await env.ds.query(`DELETE FROM ${table}`);
  await resetData(env.ds); sourceRun = randomUUID(); otherRun = randomUUID();
  tx = await makeBatch(sourceRun,'PUP-OSAS-20261006-9001');
  await makeBatch(otherRun,'PUP-OSAS-20261006-9002');
  storage = createMemoryStorage(); dir = await mkdtemp(join(tmpdir(),'ccms-receipt-')); await mkdir(join(dir,'images'));
});
// The folder was created with this exact prefix, never derived from input.
afterEach(async () => { if (dir?.startsWith(join(tmpdir(),'ccms-receipt-'))) await rm(dir,{ recursive: true, force: true }); });

describe('receipt seed safety and idempotency on PostgreSQL', () => {
  it('dry planning writes nothing and exports the exact needs header without names or emails', async () => {
    const manifest = await manifestFor(); const before = await txHash();
    const plan = await planFor(manifest); assert.equal(plan.summary.insert,1); assert.equal(plan.summary.bytes,PNG.length);
    const inv = await receiptInventory(env.ds, { sourceRun,core,asOf }); const csv = needsCsv(inv.needs);
    assert.equal(csv.split('\n')[0], 'tracking_no,transaction_id,service_code,service_name,office_code,office_name,started_manila_date,started_by_account_id');
    assert.equal((await env.ds.query('SELECT count(*)::int n FROM transaction_receipts'))[0].n,0);
    assert.equal(await txHash(),before);
  });
  it('stores real bytes/metadata, reads through the app, writes one aggregate audit and makes rerun a no-op', async () => {
    const manifest = await manifestFor(); const before = await txHash(); const baseline = await storedDigest(env.ds,{ run: sourceRun });
    const plan = await planFor(manifest); const result = await seed(plan,manifest); assert.equal(result.counts.inserted,1);
    const [r] = await env.ds.query('SELECT * FROM transaction_receipts');
    assert.equal(r.status,'ACTIVE'); assert.equal(r.uploaded_by,tx.started_by); assert.equal(r.size_bytes,PNG.length);
    assert.equal(r.amount,'150.00'); assert.equal(r.or_number,'DEMO-0001'); assert.equal(r.created_at.getTime(),r.confirmed_at.getTime());
    assert.ok(r.created_at >= tx.started_at && r.created_at <= tx.ended_at);
    assert.match(r.storage_key,new RegExp(`^receipts/${tx.transaction_id}/[a-f0-9-]+$`));
    assert.deepEqual((await readReceiptImage(env.ds,{ storage },admin(),tx.transaction_id)).bytes,PNG);
    assert.deepEqual(await storedDigest(env.ds,{ run: sourceRun }),baseline); assert.equal(await txHash(),before);
    const audit = await env.ds.query("SELECT payload FROM audit_outbox WHERE payload->>'action'='HISTORICAL_RECEIPTS_SEEDED'");
    assert.equal(audit.length,1); assert.ok(!JSON.stringify(audit).includes('DEMO-0001'));
    const next = await planFor(manifest); assert.equal(next.summary.insert,0);
    assert.equal((await seed(next,manifest)).runId,null);
    assert.equal((await env.ds.query("SELECT count(*)::int n FROM seed_runs WHERE mode='RECEIPTS'"))[0].n,1);
    await assert.rejects(new SeededReceipts1796700200000().down(env.ds),/history|would delete/i);
  });
  it('rejects changed approval/baseline, absent backup/operator, and source changes before writing', async () => {
    const manifest = await manifestFor(); const plan = await planFor(manifest);
    for (const extra of [{ expectedDigest:'0'.repeat(64) },{ baselineDigest:'0'.repeat(64) },{ backups:{} },{ operator:{ role:'office_head' } },{ pmApproval:null }]) await assert.rejects(seed(plan,manifest,extra),/requires/);
    await env.ds.query("UPDATE transactions SET service_name='changed' WHERE transaction_id=$1",[tx.transaction_id]);
    await assert.rejects(seed(plan,manifest),/changed/); assert.equal(storage.objects.size,0);
    assert.equal((await env.ds.query('SELECT count(*)::int n FROM seeded_receipts'))[0].n,0);
  });
  it('refuses no-fee, unclassified, open, wrong-batch and incomplete manifests', async () => {
    const manifest = await manifestFor();
    await assert.rejects(planFor(manifest,{ core:{ standardAsOf:async()=>({ has_fee:false }) } }),/fee-based/);
    await assert.rejects(planFor(manifest,{ core:{ standardAsOf:async()=>({}) } }),/classify/);
    await assert.rejects(planFor(manifest,{ sourceRun:otherRun }),/owned/);
    await assert.rejects(planFor([]),/cover every/);
    await env.ds.query("UPDATE transactions SET status='IN_PROGRESS',ended_at=NULL WHERE transaction_id=$1",[tx.transaction_id]);
    await assert.rejects(planFor(manifest),/completed/);
  });
  it('refuses existing OR collisions, escaped filenames, extra images, invalid bytes and duplicate ORs', async () => {
    const manifest = await manifestFor(); const other = (await env.ds.query('SELECT * FROM transactions WHERE transaction_id<>$1',[tx.transaction_id]))[0];
    await seed(await planFor(manifest),manifest);
    await assert.rejects(planFor([{ ...manifest[0],tracking_no:other.tracking_no }],{ sourceRun:otherRun }),/clashes/);
    await writeFile(join(dir,'manifest.csv'),`tracking_no,file,or_number,amount,receipt_date\n${tx.tracking_no},../escape.png,X,150,2026-10-06\n`);
    await assert.rejects(readReceiptManifest(dir,asOf),/filename/);
    await manifestFor(); await writeFile(join(dir,'images','extra.png'),PNG);
    await assert.rejects(readReceiptManifest(dir,asOf),/count/);
    await rm(join(dir,'images','extra.png')); await writeFile(join(dir,'images',`${tx.tracking_no}.png`),'not an image');
    await assert.rejects(readReceiptManifest(dir,asOf),/not a JPG or PNG/);
    await manifestFor(); const csv = await readFile(join(dir,'manifest.csv'),'utf8'); await writeFile(join(dir,'manifest.csv'),csv+csv.split('\n')[1]+'\n');
    await assert.rejects(readReceiptManifest(dir,asOf),/repeated/);
  });
  it('failed storage never becomes ACTIVE; a fresh plan can retry without duplicates', async () => {
    const manifest = await manifestFor(); const plan = await planFor(manifest);
    await assert.rejects(seed(plan,manifest,{ storage:{ kind:'memory',put:async()=>{throw Error('offline');},delete:async()=>{throw Error('offline');} } }),/partial/);
    assert.equal((await env.ds.query("SELECT count(*)::int n FROM transaction_receipts WHERE status='ACTIVE'"))[0].n,0);
    assert.equal((await env.ds.query('SELECT count(*)::int n FROM seeded_receipts'))[0].n,1);
    assert.equal((await seed(await planFor(manifest),manifest)).counts.inserted,1);
  });
  it('scoped removal purges objects before transactions, retries failure and preserves the other batch', async () => {
    const manifest = await manifestFor(); await seed(await planFor(manifest),manifest);
    const other = await storedDigest(env.ds,{ run:otherRun });
    const options = { removeRun:sourceRun };
    await assert.rejects(writeRun(env.ds,{ mode:'REMOVE_RUN',options,operator:admin(),backups,storage:{ kind:'memory',delete:async()=>{throw Error('offline');} } }),/offline/);
    assert.equal((await storedDigest(env.ds,{ run:sourceRun })).rows,1);
    assert.equal((await env.ds.query('SELECT status FROM transaction_receipts'))[0].status,'DELETED');
    const result = await writeRun(env.ds,{ mode:'REMOVE_RUN',options,operator:admin(),backups,storage });
    assert.equal(result.counts.removed,1); assert.equal(storage.objects.size,0);
    assert.equal((await env.ds.query('SELECT count(*)::int n FROM transaction_receipts'))[0].n,0);
    assert.deepEqual(await storedDigest(env.ds,{ run:otherRun }),other);
    assert.equal((await env.ds.query('SELECT count(*)::int n FROM seeded_receipts WHERE removed_at IS NOT NULL AND storage_purged_at IS NOT NULL'))[0].n,1);
  });
  it('CLI defaults to dry run and rejects ambiguous modes and missing source/date', () => {
    assert.equal(parseReceiptArgs([`--source-run=${sourceRun}`,`--as-of=${asOf}`]).write,false);
    assert.throws(()=>parseReceiptArgs([]),/required/);
    assert.throws(()=>parseReceiptArgs([`--source-run=${sourceRun}`,`--as-of=${asOf}`,'--write','--dry-run']),/Choose/);
    assert.throws(()=>parseReceiptArgs([`--source-run=${sourceRun}`,`--as-of=${asOf}`,'--write']),/receipts-dir/);
  });
  it('records a review-required summary if another writer changes any source column during storage', async () => {
    const manifest = await manifestFor(); const plan = await planFor(manifest);
    const changing = { ...storage, async put(key,bytes,type) {
      await storage.put(key,bytes,type);
      await env.ds.query("UPDATE transactions SET started_by_name='Changed externally' WHERE transaction_id=$1",[tx.transaction_id]);
    } };
    await assert.rejects(seed(plan,manifest,{ storage:changing }),/baseline changed/);
    const [run] = await env.ds.query("SELECT counts FROM seed_runs WHERE mode='RECEIPTS'");
    assert.equal(run.counts.state,'REVIEW_REQUIRED'); assert.equal(run.counts.source_unchanged,false);
    assert.equal((await env.ds.query("SELECT count(*)::int n FROM audit_outbox WHERE payload->>'action'='HISTORICAL_RECEIPTS_SEEDED'"))[0].n,1);
  });
  it('keeps removal serialized across object storage so a late upload cannot recreate a purged object', async () => {
    const manifest = await manifestFor(); const plan = await planFor(manifest);
    let reached; let release;
    const uploading = new Promise((resolve) => { reached=resolve; });
    const continueUpload = new Promise((resolve) => { release=resolve; });
    const paused = { ...storage, async put(key,bytes,type) { reached(); await continueUpload; await storage.put(key,bytes,type); } };
    const writing = seed(plan,manifest,{ storage:paused });
    await uploading;
    const contender = env.ds.createQueryRunner(); await contender.connect();
    try {
      const [{ locked }] = await contender.query('SELECT pg_try_advisory_lock(43436,700) AS locked');
      if (locked) await contender.query('SELECT pg_advisory_unlock(43436,700)');
      assert.equal(locked,false,'the same mutex used by seed removal remains held during the put');
    } finally { release(); await contender.release(); }
    await writing;
    await writeRun(env.ds,{ mode:'REMOVE_RUN',options:{ removeRun:sourceRun },operator:admin(),backups,storage });
    assert.equal(storage.objects.size,0);
    assert.equal((await storedDigest(env.ds,{ run:sourceRun })).rows,0);
  });
});
