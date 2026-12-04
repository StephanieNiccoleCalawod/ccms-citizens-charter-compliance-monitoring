import { randomUUID } from 'node:crypto';
import { ANALYTICS_SOURCE_COLUMNS, buildAnalyticsEvent, isSeededTrackingNo, recordAudit, serviceApiBase, snapshotFromTransactionRow } from 'ccms-shared';
import { ALGORITHM_VERSION } from './config.js';
import { businessRecord, planDigest } from './planner.js';
import { sha256, uuidFromName } from './random.js';
import { receiptStorage } from '../receipts/storage.js';
import { prepareReceiptRemoval } from './receipt-removal.js';

// Sprint 6 TT1 writer: the dedicated import path. It never calls the Start/Complete endpoints or modules, never touches
// tracking_sequences, queues no email (no transaction_emails row, receipt status NONE, no client email), sends nothing to
// FMS/SCMS, writes no calendar data, and writes no per-row business audit. It does publish every row to the TT2 analytics
// outbox (the supported path) and appends exactly one "Historical records import" summary audit per successful run.
//
// One Operations database transaction per run, serialized by an advisory lock. Cross-database cleanup of the Oversight
// projection uses Oversight's own service-key command after the Operations commit; it is retried by any later run.

export const SEED_LOCK = [43436, 700];
const RESERVED = String.raw`-[0-9]{8}-9[0-9]{3}$`;
const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result);

export class SeedWriteError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'SeedWriteError';
    this.details = details;
  }
}

/** Rows in the reserved range: owned (listed in seeded_transactions, not removed) vs unowned (an ambiguity). */
export async function reservedRangeState(queryable) {
  const [state] = await queryable.query(
    `SELECT count(*) FILTER (WHERE s.transaction_id IS NOT NULL)::int AS owned,
            count(*) FILTER (WHERE s.transaction_id IS NULL AND right(t.tracking_no, 4)::int >= 9001)::int AS unowned
       FROM transactions t
       LEFT JOIN seeded_transactions s ON s.transaction_id = t.transaction_id AND s.removed_at IS NULL
      WHERE t.tracking_no ~ $1`,
    [RESERVED],
  );
  const [pending] = await queryable.query('SELECT count(*)::int AS n FROM seeded_transactions WHERE removed_at IS NOT NULL AND oversight_purged_at IS NULL');
  return { owned: state.owned, unowned: state.unowned, pendingOversightPurge: pending.n };
}

/** Deletes only the selected owned rows, ratings and delivery rows; keeps transaction provenance for retryable purges. */
async function removeOwned(manager, runId, { onlyRun = null } = {}) {
  const owned = await manager.query('SELECT transaction_id FROM seeded_transactions WHERE removed_at IS NULL AND ($1::uuid IS NULL OR run_id = $1) ORDER BY transaction_id FOR UPDATE', [onlyRun]);
  const ids = owned.map((r) => r.transaction_id);
  if (!ids.length) return { removed: 0, outbox: 0, ratings: 0 };
  // Lock the rows first so a live Complete/Cancel on a seeded open row cannot interleave.
  await manager.query('SELECT transaction_id FROM transactions WHERE transaction_id = ANY($1::uuid[]) ORDER BY transaction_id FOR UPDATE', [ids]);
  const [blocked] = await manager.query(`SELECT count(*)::int AS n FROM transaction_receipts r LEFT JOIN seeded_receipts s USING(attachment_id)
    WHERE r.transaction_id=ANY($1::uuid[]) AND (s.attachment_id IS NULL OR s.removed_at IS NULL OR s.storage_purged_at IS NULL)`, [ids]);
  if (blocked.n) throw new SeedWriteError('Receipt removal is incomplete or an unowned receipt exists; use the reviewed --remove/--remove-run workflow');
  await manager.query('DELETE FROM transaction_receipts WHERE transaction_id=ANY($1::uuid[]) AND attachment_id IN (SELECT attachment_id FROM seeded_receipts WHERE removed_at IS NOT NULL AND storage_purged_at IS NOT NULL)', [ids]);
  await manager.query('DELETE FROM seeded_ratings WHERE rating_id IN (SELECT rating_id FROM service_ratings WHERE transaction_id = ANY($1::uuid[]))', [ids]);
  const ratings = rowsOf(await manager.query('DELETE FROM service_ratings WHERE transaction_id = ANY($1::uuid[]) RETURNING rating_id', [ids])).length;
  const outbox = rowsOf(await manager.query('DELETE FROM analytics_outbox WHERE transaction_id = ANY($1::uuid[]) RETURNING event_id', [ids])).length;
  await manager.query('DELETE FROM transaction_emails WHERE transaction_id = ANY($1::uuid[])', [ids]);
  const removed = rowsOf(await manager.query('DELETE FROM transactions WHERE transaction_id = ANY($1::uuid[]) RETURNING transaction_id', [ids])).length;
  await manager.query('UPDATE seeded_transactions SET removed_at = now(), removed_by_run = $2 WHERE transaction_id = ANY($1::uuid[])', [ids, runId]);
  // Audit history (append-only) is never touched: entries a person made on a seeded open row stay.
  return { removed, outbox, ratings };
}

const INSERT_COLUMNS = [
  ['transaction_id', 'uuid'], ['tracking_no', 'varchar(60)'], ['service_id', 'uuid'], ['service_code', 'text'], ['service_name', 'text'],
  ['office_id', 'uuid'], ['office_code', 'varchar(20)'], ['office_name', 'text'], ['service_classification', 'varchar(20)'],
  ['standard_id', 'uuid'], ['standard_duration_days', 'int'], ['standard_duration_hours', 'int'], ['standard_duration_minutes', 'int'],
  ['client_type', 'varchar(20)'], ['started_at', 'timestamptz'], ['started_by', 'uuid'], ['started_by_name', 'varchar(200)'],
  ['started_by_position', 'varchar(100)'], ['ended_at', 'timestamptz'], ['ended_by', 'uuid'], ['status', 'varchar(20)'],
  ['elapsed_working_minutes', 'int'], ['is_compliant', 'boolean'], ['variance_minutes', 'int'],
  ['registry_student_number', 'varchar(30)'], ['registry_status', 'varchar(12)'], ['registry_miss_reason', 'varchar(20)'],
];

function toRecord(row, runId) {
  const record = {};
  for (const [name] of INSERT_COLUMNS) record[name] = row[name] ?? null;
  record.transaction_id = uuidFromName(`${runId}|${row.tracking_no}`);
  return record;
}

async function insertRows(manager, records) {
  const names = INSERT_COLUMNS.map(([n]) => n);
  for (let i = 0; i < records.length; i += 200) {
    const chunk = records.slice(i, i + 200);
    // No contact data, no email, no reference, receipt NONE, never backdated or outside hours; analytics version 1 (the
    // single snapshot published below).
    await manager.query(
      `INSERT INTO transactions (${names.join(', ')}, counter_id, client_reference, client_email, is_backdated, started_outside_hours,
                                 receipt_email_status, held_minutes, analytics_event_version, version)
       SELECT ${names.map((n) => `x.${n}`).join(', ')}, NULL, NULL, NULL, false, false, 'NONE', 0, 1, 1
         FROM jsonb_to_recordset($1::jsonb) AS x(${INSERT_COLUMNS.map(([n, t]) => `${n} ${t}`).join(', ')})`,
      [JSON.stringify(chunk)],
    );
  }
}

async function publishAnalytics(manager, ids, occurredAt) {
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = await manager.query(`SELECT ${ANALYTICS_SOURCE_COLUMNS.join(', ')} FROM transactions WHERE transaction_id = ANY($1::uuid[]) ORDER BY transaction_id`, [chunk]);
    const events = rows.map((row) => buildAnalyticsEvent({
      eventType: row.status === 'COMPLETED' ? 'TRANSACTION_RESULT_COMPUTED' : 'TRANSACTION_STARTED',
      snapshot: snapshotFromTransactionRow(row),
      eventId: randomUUID(),
      occurredAt,
    }));
    await manager.query(
      `INSERT INTO analytics_outbox (event_id, transaction_id, event_version, event_type, payload)
       SELECT x.event_id, x.transaction_id, x.event_version, x.event_type, x.payload
         FROM jsonb_to_recordset($1::jsonb) AS x(event_id uuid, transaction_id uuid, event_version int, event_type varchar(40), payload jsonb)`,
      [JSON.stringify(events.map((e) => ({ event_id: e.event_id, transaction_id: e.snapshot.transaction_id, event_version: e.snapshot.event_version, event_type: e.event_type, payload: e })))],
    );
  }
}

/**
 * Runs one IMPORT / APPEND / REMOVE / REMOVE_RUN. Returns { runId, counts }. The summary audit entry is part of
 * the same database transaction, with an id derived from the run id (idempotent delivery to the Logs service).
 */
export async function writeRun(dataSource, { mode, plan = null, options, operator, inputsDigest = null, backups, storage = receiptStorage() }) {
  if (!['IMPORT', 'APPEND', 'REMOVE', 'REMOVE_RUN'].includes(mode)) throw new SeedWriteError('Unknown seed write mode');
  if (mode === 'REMOVE' || mode === 'REMOVE_RUN') {
    if ((await reservedRangeState(dataSource)).unowned) throw new SeedWriteError('Unowned reserved transactions; stop before receipt removal');
    if (mode === 'REMOVE_RUN') {
      const [target] = await dataSource.query('SELECT mode FROM seed_runs WHERE run_id=$1', [options.removeRun]);
      if (!target || !['IMPORT', 'APPEND'].includes(target.mode)) throw new SeedWriteError('Target must be an IMPORT or APPEND run');
    }
    await prepareReceiptRemoval(dataSource, { onlyRun: mode === 'REMOVE_RUN' ? options.removeRun : null, storage, lock: SEED_LOCK });
  }
  const runId = randomUUID();
  const now = new Date();
  const counts = await dataSource.transaction(async (manager) => {
    await manager.query("SET LOCAL lock_timeout = '15s'");
    await manager.query('SELECT pg_advisory_xact_lock($1, $2)', SEED_LOCK);
    const state = await reservedRangeState(manager);
    if (mode === 'APPEND') await assertAppendWindow(manager, options.from);
    if (mode === 'APPEND' && options.expectedPlan && plan?.digest !== options.expectedPlan) throw new SeedWriteError('Plan digest changed since the PM dry run');
    if (mode === 'APPEND' && options.baselineRun) {
      const baseline = await storedDigest(manager, { run: options.baselineRun });
      if (!baseline.rows || baseline.digest !== options.baselineDigest) throw new SeedWriteError('Batch 1 digest changed; stop for PM');
    }
    if (mode === 'REMOVE_RUN') {
      const [target] = await manager.query("SELECT mode FROM seed_runs WHERE run_id = $1", [options.removeRun]);
      if (!target || !['IMPORT', 'APPEND'].includes(target.mode)) throw new SeedWriteError('Target must be an IMPORT or APPEND run');
      const [{ active, pending }] = await manager.query('SELECT count(*) FILTER (WHERE removed_at IS NULL)::int AS active, count(*) FILTER (WHERE removed_at IS NOT NULL AND oversight_purged_at IS NULL)::int AS pending FROM seeded_transactions WHERE run_id = $1', [options.removeRun]);
      if (!active && !pending) throw new SeedWriteError('That run has no rows left to remove');
      // A partially completed removal must remain retryable through the same command.
      if (!active && pending) {
        const [previous] = await manager.query('SELECT removed_by_run FROM seeded_transactions WHERE run_id=$1 AND removed_at IS NOT NULL AND oversight_purged_at IS NULL ORDER BY removed_at DESC LIMIT 1', [options.removeRun]);
        return { mode, removed: 0, target_run_id: options.removeRun, existing_run_id: previous.removed_by_run, retry_purge: true };
      }
    }
    if (state.unowned) {
      throw new SeedWriteError(`${state.unowned} row(s) in the reserved 9001-9999 range are not owned by an import. Review them; nothing was changed.`, { unowned: state.unowned });
    }
    await manager.query(
      `INSERT INTO seed_runs (run_id, mode, algorithm_version, random_seed, period_from, period_to, as_of, operator_id, inputs_digest, target_run_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [runId, mode, ALGORITHM_VERSION, options.seed ?? null, options.from ?? null, options.to ?? null, options.asOf ?? null, operator.id, inputsDigest, options.removeRun ?? null],
    );
    const removal = mode === 'APPEND' ? { removed: 0, outbox: 0, ratings: 0 } : await removeOwned(manager, runId, { onlyRun: mode === 'REMOVE_RUN' ? options.removeRun : null });
    const result = { mode, removed: removal.removed, removed_outbox_events: removal.outbox, removed_ratings: removal.ratings, inserted_completed: 0, inserted_open: 0, late: 0 };
    if (mode === 'IMPORT' || mode === 'APPEND') {
      const rows = [...plan.completed, ...plan.open];
      const tracking = rows.map((r) => r.tracking_no);
      if (!tracking.every(isSeededTrackingNo)) throw new SeedWriteError('A planned tracking number is outside the reserved range');
      const taken = await manager.query('SELECT count(*)::int AS n FROM transactions WHERE tracking_no = ANY($1::text[])', [tracking]);
      if (taken[0].n) throw new SeedWriteError(`${taken[0].n} planned tracking number(s) are already used. Nothing was changed.`);
      const records = rows.map((row) => toRecord(row, runId));
      try {
        await insertRows(manager, records);
      } catch (err) {
        if (err?.constraint === 'transactions_one_open_per_staff_uq' || /one_open_per_staff/.test(err?.message ?? '')) {
          throw new SeedWriteError('A staff account started a live transaction since the plan was made (one open per staff). Run the dry run again.');
        }
        throw err;
      }
      await manager.query(
        `INSERT INTO seeded_transactions (transaction_id, run_id, tracking_no)
         SELECT x.transaction_id, $2, x.tracking_no FROM jsonb_to_recordset($1::jsonb) AS x(transaction_id uuid, tracking_no varchar(60))`,
        [JSON.stringify(records.map((r) => ({ transaction_id: r.transaction_id, tracking_no: r.tracking_no }))), runId],
      );
      await publishAnalytics(manager, records.map((r) => r.transaction_id), now);
      Object.assign(result, {
        inserted_completed: plan.completed.length,
        inserted_open: plan.open.length,
        late: plan.completed.filter((r) => r.is_compliant === false).length,
        plan_digest: plan.digest,
      });
    }
    await manager.query('UPDATE seed_runs SET counts = $2::jsonb WHERE run_id = $1', [runId, JSON.stringify(result)]);
    await recordAudit(manager, {
      auditId: uuidFromName(`seed-audit|${runId}`),
      actor: operator,
      action: mode === 'APPEND' ? 'HISTORICAL_RECORDS_APPENDED' : mode === 'IMPORT' ? 'HISTORICAL_RECORDS_IMPORTED' : 'HISTORICAL_RECORDS_REMOVED',
      entityType: 'historical_import',
      entityId: runId,
      // Counts, period, seed, version and backup references only: no names, numbers, emails or account lists.
      after: {
        run_id: runId, mode, target_run_id: options.removeRun ?? null, period_from: options.from ?? null, period_to: options.to ?? null, as_of: options.asOf ?? null,
        random_seed: options.seed ?? null, algorithm_version: ALGORITHM_VERSION, inputs_digest: inputsDigest, ...result,
        pm_approval: options.pmApproval ?? null,
        baseline_run: options.baselineRun ?? null, baseline_digest: options.baselineDigest ?? null,
        backups: { operations: backups.operations, oversight: backups.oversight },
      },
      occurredAt: now,
    });
    return result;
  });
  return { runId: counts.existing_run_id ?? runId, counts };
}

/**
 * Removes the Oversight projection rows of every removed seeded transaction not yet purged (any earlier run included), in
 * batches of 500, through Oversight's seeded-only purge command. Safe to repeat. Returns { purged, tombstoned, pending }.
 */
export async function purgeOversight(dataSource, { oversightUrl, serviceKey, fetchImpl = fetch, timeoutMs = 20_000 }) {
  const base = serviceApiBase(oversightUrl);
  let purged = 0;
  let tombstoned = 0;
  for (;;) {
    const batch = await dataSource.query(
      `SELECT transaction_id, tracking_no FROM seeded_transactions
        WHERE removed_at IS NOT NULL AND oversight_purged_at IS NULL ORDER BY transaction_id LIMIT 500`,
    );
    if (!batch.length) break;
    let response;
    try {
      response = await fetchImpl(`${base}/internal/analytics-purge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-service-key': serviceKey ?? '', 'x-correlation-id': randomUUID() },
        body: JSON.stringify({ items: batch }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new SeedWriteError('Oversight could not be reached for the analytics purge');
    }
    if (!response.ok) throw new SeedWriteError(`Oversight answered ${response.status} to the analytics purge`);
    const body = await response.json();
    purged += body.purged ?? 0;
    tombstoned += body.tombstoned ?? 0;
    await dataSource.query('UPDATE seeded_transactions SET oversight_purged_at = now() WHERE transaction_id = ANY($1::uuid[])', [batch.map((r) => r.transaction_id)]);
  }
  const [{ n }] = await dataSource.query('SELECT count(*)::int AS n FROM seeded_transactions WHERE removed_at IS NOT NULL AND oversight_purged_at IS NULL');
  return { purged, tombstoned, pending: n };
}

/** Reads the owned rows back and computes the same business digest as the plan (read only). */
export async function storedDigest(queryable, { run = null } = {}) {
  const rows = await queryable.query(
    `SELECT t.* FROM transactions t JOIN seeded_transactions s ON s.transaction_id = t.transaction_id AND s.removed_at IS NULL WHERE ($1::uuid IS NULL OR s.run_id = $1) ORDER BY t.tracking_no, t.transaction_id`, [run],
  );
  return { rows: rows.length, digest: planDigest(rows), sample: rows.length ? sha256(JSON.stringify(businessRecord(rows[0]))).slice(0, 8) : null };
}

export async function assertAppendWindow(queryable, from) {
  const [row] = await queryable.query(`SELECT max((t.started_at AT TIME ZONE 'Asia/Manila')::date)::text AS last_completed
    FROM transactions t JOIN seeded_transactions s USING (transaction_id)
    WHERE s.removed_at IS NULL AND t.status = 'COMPLETED'`);
  if (row.last_completed && from <= row.last_completed) throw new SeedWriteError(`--from must be after ${row.last_completed}, the last seeded completed day (append never overlaps)`);
  return row.last_completed;
}
