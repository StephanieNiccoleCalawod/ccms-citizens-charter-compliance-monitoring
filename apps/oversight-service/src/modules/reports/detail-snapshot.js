import { toManilaDate } from 'ccms-shared';
import { computeKpis } from '../analytics/kpi.js';

// The same period membership used by the office KPI: starts by start date,
// completed results by end date, and current open work regardless of date.
// Selecting explicit columns keeps personal data out of the report snapshot.
export const DETAIL_SNAPSHOT_SQL = `SELECT tracking_no, office_id, service_id, started_at, ended_at, status, outcome,
    is_compliant, variance_minutes, elapsed_working_minutes, is_backdated, started_outside_hours,
    registry_status, registry_miss_reason, started_by_user_id, ended_by_user_id, queue_wait_minutes
  FROM analytics_transactions
  WHERE ((started_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Manila')
      AND started_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Manila'))
    OR (status = 'COMPLETED' AND ended_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Manila')
      AND ended_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Manila'))
    OR status IN ('IN_PROGRESS', 'ON_HOLD'))
    AND ($3::uuid IS NULL OR office_id = $3::uuid)
    AND ($4::uuid IS NULL OR service_id = $4::uuid)
  ORDER BY office_id, service_id, started_at, transaction_id`;

const inPeriod = (value, period) => {
  if (!value) return false;
  const date = toManilaDate(value);
  return date >= period.from && date <= period.to;
};
const iso = (value) => value ? new Date(value).toISOString() : null;

export function detailSnapshotRows(rows, period) {
  return rows.map((row) => {
    const received = inPeriod(row.started_at, period);
    const completed = row.status === 'COMPLETED' && inPeriod(row.ended_at, period)
      && (row.outcome == null || row.outcome === 'GRANTED' || row.outcome === 'DISAPPROVED');
    const autoLate = received && row.status === 'AUTO_CLOSED' && row.is_compliant !== true;
    return {
      tracking_no: row.tracking_no, office_id: row.office_id, service_id: row.service_id,
      started_at: iso(row.started_at), ended_at: iso(row.ended_at),
      // The analytics projection does not contain a Charter deadline instant.
      charter_deadline: null,
      elapsed_working_minutes: row.elapsed_working_minutes ?? null,
      status: row.status, outcome: row.outcome ?? null,
      is_compliant: row.is_compliant ?? null, variance_minutes: row.variance_minutes ?? null,
      counts: { received, completed, on_time: completed && row.is_compliant === true,
        late: (completed && row.is_compliant === false) || autoLate,
        early: completed && row.is_compliant === true && Number.isFinite(row.variance_minutes) && row.variance_minutes < 0,
        pending: row.status === 'IN_PROGRESS' || row.status === 'ON_HOLD' },
    };
  });
}

export async function loadDetailSnapshot(db, { officeId, serviceId, period }) {
  const rows = await db.query(DETAIL_SNAPSHOT_SQL, [period.from, period.to, officeId, serviceId]);
  return detailSnapshotRows(rows, period);
}

/** Compute both KPI views and the detail snapshot from one database read. */
export async function loadReconciledSnapshot(db, { officeId, serviceId, period, now }) {
  const rows = await db.query(DETAIL_SNAPSHOT_SQL, [period.from, period.to, officeId, serviceId]);
  const scope = { officeId, serviceId, from: period.from, to: period.to, now };
  return {
    total: computeKpis(rows, { ...scope, groupBy: 'total' }),
    byService: computeKpis(rows, { ...scope, groupBy: 'service' }),
    detail: detailSnapshotRows(rows, period),
  };
}
