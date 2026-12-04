import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { parse } from 'csv-parse/sync';
import { isSeededTrackingNo, recordAudit, toManilaDate } from 'ccms-shared';
import { checkReceiptFile, parseReceiptDetails } from '../receipts/receipts.js';
import { serviceHasFee } from '../receipts/fee-check.js';
import { SEED_LOCK, storedDigest } from './writer.js';
import { RECEIPT_MAX_BYTES } from '../../../migrations/1794900200000-Cc045TransactionReceipts.js';

const hash = (x) => createHash('sha256').update(x).digest('hex');
const columns = ['tracking_no', 'file', 'or_number', 'amount', 'receipt_date'];
export const NEEDS_COLUMNS = ['tracking_no', 'transaction_id', 'service_code', 'service_name', 'office_code', 'office_name', 'started_manila_date', 'started_by_account_id'];
export function needsCsv(rows) {
  const cell = (s) => `"${String(s ?? '').replaceAll('"', '""')}"`;
  return [NEEDS_COLUMNS.join(','), ...rows.map((r) => NEEDS_COLUMNS.map((k) => cell(r[k])).join(','))].join('\n') + '\n';
}

export async function readReceiptManifest(directory, today) {
  const base = await realpath(resolve(directory));
  const imageRoot = await realpath(join(base, 'images'));
  if (!imageRoot.startsWith(base + sep)) throw new Error('Images must remain inside the receipt folder');
  const csv = await readFile(join(base, 'manifest.csv'), 'utf8');
  let header;
  const rows = parse(csv, { bom: true, columns: (names) => { header = names; return names; }, skip_empty_lines: true });
  if (JSON.stringify(header) !== JSON.stringify(columns) || !rows.length) throw new Error('Expected a nonempty manifest with tracking_no,file,or_number,amount,receipt_date');
  const seen = new Set(); const numbers = new Set();
  const loaded = [];
  for (const row of rows) {
    if (!isSeededTrackingNo(row.tracking_no) || seen.has(row.tracking_no)) throw new Error('Invalid or repeated tracking number');
    seen.add(row.tracking_no);
    if (row.file !== `${row.tracking_no}.png`) throw new Error('Receipt filename must match its tracking number');
    const file = await realpath(join(imageRoot, row.file));
    if (!file.startsWith(imageRoot + sep)) throw new Error('Receipt file escapes the images folder');
    const size = (await stat(file)).size;
    if (size < 1 || size > RECEIPT_MAX_BYTES) throw new Error('Receipt image must be 1 byte to 2 MiB');
    const bytes = await readFile(file);
    checkReceiptFile({ bytes, fileName: row.file, declaredType: 'image/png' });
    const details = parseReceiptDetails(row, { today });
    if (numbers.has(details.orNumber)) throw new Error('Repeated OR number in manifest');
    numbers.add(details.orNumber);
    loaded.push({ ...row, amount: details.amount, or_number: details.orNumber, bytes, size_bytes: bytes.length, sha256: hash(bytes) });
  }
  const files = await readdir(imageRoot);
  if (files.length !== rows.length || files.some((name) => !loaded.some((r) => r.file === name))) throw new Error('Image count/files must exactly match the manifest');
  return loaded.sort((a, b) => a.tracking_no.localeCompare(b.tracking_no));
}

/** Read the actual owned rows. Fee decisions always come through the same Core lookup as live upload/completion. */
export async function receiptInventory(q, { sourceRun, core, asOf }) {
  const [source] = await q.query('SELECT mode FROM seed_runs WHERE run_id=$1', [sourceRun]);
  if (!source || !['IMPORT', 'APPEND'].includes(source.mode)) throw new Error('Unknown source transaction batch');
  const transactions = await q.query(`SELECT t.*, s.run_id,
    (SELECT attachment_id FROM transaction_receipts r WHERE r.transaction_id=t.transaction_id AND r.status IN ('PENDING','ACTIVE')) AS live_receipt_id,
    (SELECT status FROM transaction_receipts r WHERE r.transaction_id=t.transaction_id AND r.status IN ('PENDING','ACTIVE')) AS live_receipt_status
    FROM transactions t JOIN seeded_transactions s USING(transaction_id)
    WHERE s.run_id=$1 AND s.removed_at IS NULL ORDER BY t.tracking_no`, [sourceRun]);
  const fees = new Map();
  for (const t of transactions) if (!fees.has(t.service_id)) {
    const fee = await serviceHasFee(core, t.service_id, asOf);
    if (typeof fee !== 'boolean') throw new Error(`Core could not classify ${t.service_code}; seed receipts require an explicit fee decision`);
    fees.set(t.service_id, fee);
  }
  const needs = []; const perOffice = {}; const perService = {};
  let completed = 0; let feeCompleted = 0; let skipped = 0; let pending = 0; let feeOpen = 0;
  for (const t of transactions) {
    if (t.status !== 'COMPLETED') { if (fees.get(t.service_id) && ['IN_PROGRESS','ON_HOLD'].includes(t.status)) feeOpen++; continue; }
    completed++;
    if (!fees.get(t.service_id)) continue;
    feeCompleted++;
    perOffice[t.office_code] = (perOffice[t.office_code] ?? 0) + 1;
    perService[t.service_code] = (perService[t.service_code] ?? 0) + 1;
    if (t.live_receipt_id) { skipped++; if (t.live_receipt_status === 'PENDING') pending++; continue; }
    needs.push({ ...t, started_manila_date: toManilaDate(t.started_at), started_by_account_id: t.started_by });
  }
  const baseline = await storedDigest(q, { run: sourceRun });
  const physicalDigest = hash(JSON.stringify(transactions));
  const transactionDigest = hash(JSON.stringify(transactions.map((t) => Object.fromEntries(Object.entries(t).filter(([k]) => !k.startsWith('live_receipt_'))))));
  return { transactions, needs, fees, baseline, physicalDigest, transactionDigest, summary: { completed, feeCompleted, feeOpen, expectedImages: needs.length, skipped, pending, perOffice, perService, unclassified: 0 } };
}

export async function planReceiptSeed(q, { sourceRun, core, asOf, manifest }) {
  const inventory = await receiptInventory(q, { sourceRun, core, asOf });
  const byTracking = new Map(inventory.transactions.map((t) => [t.tracking_no, t]));
  const numbers = manifest.map((r) => r.or_number);
  const collisions = await q.query('SELECT or_number,transaction_id FROM transaction_receipts WHERE or_number=ANY($1::text[])', [numbers]);
  const rows = [];
  for (const m of manifest) {
    const t = byTracking.get(m.tracking_no);
    if (!t || t.status !== 'COMPLETED' || !inventory.fees.get(t.service_id)) throw new Error('Every manifest row must match an owned, completed, fee-based transaction in this source batch');
    if (collisions.some((r) => r.or_number === m.or_number && r.transaction_id !== t.transaction_id)) throw new Error('OR number clashes with an existing receipt');
    const start = new Date(t.started_at).getTime(); const end = new Date(t.ended_at).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || m.receipt_date > toManilaDate(t.started_at)) throw new Error('Receipt date or transaction time range is invalid');
    rows.push({ ...m, transaction_id: t.transaction_id, office_id: t.office_id, uploaded_by: t.started_by,
      at: new Date(start + Math.floor((end - start) / 2)).toISOString(), skip: Boolean(t.live_receipt_id) });
  }
  if (inventory.needs.some((t) => !manifest.some((m) => m.tracking_no === t.tracking_no))) throw new Error('Manifest must cover every missing completed fee-based transaction in the source batch');
  const records = rows.map(({ bytes: _bytes, ...r }) => r);
  const digest = hash(JSON.stringify({ sourceRun, asOf, physicalDigest: inventory.physicalDigest, feeDecisions: [...inventory.fees].sort(([a],[b]) => a.localeCompare(b)), records }));
  return { sourceRun, asOf, rows, digest, baseline: inventory.baseline, physicalDigest: inventory.physicalDigest, transactionDigest: inventory.transactionDigest,
    summary: { ...inventory.summary, manifestImages: rows.length, insert: rows.filter((r) => !r.skip).length,
      bytes: rows.filter((r) => !r.skip).reduce((n, r) => n + r.size_bytes, 0) } };
}

/** Caller has validated demo/allowlist/operator/backups/PM approval. Reservations are durable before object writes.
 * A failed/interrupted run leaves only identified PENDING/DELETED rows for normal storage cleanup; replan before retrying.
 */
export async function writeReceiptSeed(ds, options) {
  const runner = ds.createQueryRunner(); await runner.connect();
  let locked = false;
  try {
    [{ locked }] = await runner.query('SELECT pg_try_advisory_lock($1,$2) AS locked', SEED_LOCK);
    if (!locked) throw new Error('Another seed operation is running; retry after it finishes');
    // Keep the seed mutex across durable reservations AND external storage, without holding a SQL transaction open.
    // Reuse this connection for short transactions so its nested advisory xact lock is reentrant.
    return await writeReceiptSeedLocked({ query: (sql,args) => runner.query(sql,args), transaction: (fn) => runner.manager.transaction(fn) }, options);
  } finally {
    try { if (locked) await runner.query('SELECT pg_advisory_unlock($1,$2)', SEED_LOCK); }
    finally { await runner.release(); }
  }
}

async function writeReceiptSeedLocked(ds, { plan, core, manifest, operator, backups, expectedDigest, baselineDigest, pmApproval, storage }) {
  if (!storage || storage.kind === 'none' || operator?.role !== 'super_admin' || !backups?.operations || !backups?.oversight || !pmApproval || expectedDigest !== plan.digest || baselineDigest !== plan.baseline.digest) throw new Error('Receipt write requires storage, active verified operator, backups and the reviewed plan/baseline');
  const runId = randomUUID(); let reserved = []; const counts = { inserted: 0, skipped: plan.summary.skipped, failed: 0, bytes: 0 };
  await ds.transaction(async (m) => {
    await m.query('SELECT pg_advisory_xact_lock($1,$2)', SEED_LOCK);
    await m.query('LOCK TABLE transaction_receipts IN SHARE ROW EXCLUSIVE MODE');
    await m.query(`SELECT t.transaction_id FROM transactions t JOIN seeded_transactions s USING(transaction_id)
      WHERE s.run_id=$1 AND s.removed_at IS NULL ORDER BY t.transaction_id FOR UPDATE OF t`, [plan.sourceRun]);
    const current = await planReceiptSeed(m, { sourceRun: plan.sourceRun, core, asOf: plan.asOf, manifest });
    if (current.digest !== expectedDigest) throw new Error('Receipt plan or source baseline changed since dry run');
    reserved = current.rows.filter((r) => !r.skip).map((r) => { const id = randomUUID(); return { ...r, attachment_id: id, storage_key: `receipts/${r.transaction_id}/${id}` }; });
    if (!reserved.length) return; // idempotent no-op: no phantom seed run or audit
    await m.query(`INSERT INTO seed_runs (run_id,mode,algorithm_version,operator_id,inputs_digest,target_run_id,counts)
      VALUES ($1,'RECEIPTS','receipts-v1',$2,$3,$4,$5::jsonb)`, [runId, operator.id, plan.digest, plan.sourceRun, JSON.stringify({ state: 'PENDING', expected: reserved.length })]);
    for (const r of reserved) {
      await m.query(`INSERT INTO transaction_receipts (attachment_id,transaction_id,office_id,status,storage_key,content_type,size_bytes,sha256,or_number,amount,receipt_date,uploaded_by)
        VALUES ($1,$2,$3,'PENDING',$4,'image/png',$5,$6,$7,$8::numeric,$9::date,$10)`,
      [r.attachment_id,r.transaction_id,r.office_id,r.storage_key,r.size_bytes,r.sha256,r.or_number,r.amount,r.receipt_date,r.uploaded_by]);
      await m.query('INSERT INTO seeded_receipts (attachment_id,transaction_id,run_id,storage_key) VALUES ($1,$2,$3,$4)', [r.attachment_id,r.transaction_id,runId,r.storage_key]);
    }
  });
  if (!reserved.length) return { runId: null, counts };
  let failure;
  for (const r of reserved) {
    try {
      await storage.put(r.storage_key, r.bytes, 'image/png');
      await ds.transaction(async (m) => {
        const [t] = await m.query('SELECT status FROM transactions WHERE transaction_id=$1 FOR UPDATE', [r.transaction_id]);
        if (t?.status !== 'COMPLETED') throw new Error('Source transaction changed during receipt storage');
        const updated = await m.query(`UPDATE transaction_receipts r SET status='ACTIVE',created_at=$2,confirmed_at=$2
          WHERE attachment_id=$1 AND status='PENDING' AND EXISTS
          (SELECT 1 FROM seeded_receipts s WHERE s.attachment_id=r.attachment_id AND s.removed_at IS NULL) RETURNING attachment_id`, [r.attachment_id,r.at]);
        if (!(Array.isArray(updated[0]) ? updated[0] : updated).length) throw new Error('Receipt reservation is no longer active');
      });
      counts.inserted++; counts.bytes += r.size_bytes;
    } catch {
      counts.failed++; failure = true;
      await ds.query(`UPDATE transaction_receipts SET status='DELETED',deleted_at=now(),or_number=NULL,amount=NULL,receipt_date=NULL WHERE attachment_id=$1 AND status='PENDING'`, [r.attachment_id]);
      // Provenance exists even if cleanup fails. Do not discard the key or claim the object was purged.
      try { await storage.delete(r.storage_key); await ds.query('UPDATE transaction_receipts SET storage_purged_at=now() WHERE attachment_id=$1', [r.attachment_id]); } catch { /* normal cleanup retries */ }
    }
  }
  await ds.transaction(async (m) => {
    const after = await storedDigest(m, { run: plan.sourceRun });
    const sourceRows = await m.query(`SELECT t.*,s.run_id FROM transactions t JOIN seeded_transactions s USING(transaction_id)
      WHERE s.run_id=$1 AND s.removed_at IS NULL ORDER BY t.tracking_no`, [plan.sourceRun]);
    const afterTransactionDigest = hash(JSON.stringify(sourceRows));
    counts.source_unchanged = after.digest === baselineDigest && afterTransactionDigest === plan.transactionDigest;
    await m.query('UPDATE seed_runs SET counts=$2::jsonb WHERE run_id=$1', [runId, JSON.stringify({ ...counts, state: !counts.source_unchanged ? 'REVIEW_REQUIRED' : failure ? 'PARTIAL' : 'COMPLETE' })]);
    await recordAudit(m, { actor: operator, action: 'HISTORICAL_RECEIPTS_SEEDED', entityType: 'historical_import', entityId: runId,
      after: { run_id: runId, source_run: plan.sourceRun, plan_digest: plan.digest, baseline_digest: after.digest,
        transaction_digest_before: plan.transactionDigest, transaction_digest_after: afterTransactionDigest, ...counts, backups, pm_approval: pmApproval } });
  });
  if (!counts.source_unchanged) throw new Error(`Source transaction baseline changed during receipt seed run ${runId}; run recorded for review`);
  if (failure) throw new Error(`Receipt seed run ${runId} is partial: ${counts.inserted} inserted, ${counts.failed} failed; clean up and replan before retrying`);
  return { runId, counts };
}
