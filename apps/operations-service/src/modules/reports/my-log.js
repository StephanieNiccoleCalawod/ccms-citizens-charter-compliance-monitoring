import { Errors, ROLES, ROLE_LABELS, isUuid, toManilaDate, toManilaDateTime } from 'ccms-shared';

// UAT-06: the log of MY OWN transactions, for an Office Staff member or an Office Head. No switch and no grant is needed: it is
// always the caller's own log. The server decides what is in it (never the screen): the person is the signed-in account, the office
// is that account's office, and there is no way to ask for another person's log. A log is made when asked and is never stored or
// listed, so an Office Head's log can never be returned to a staff member. "Prepared by" is the name and role of the signed-in
// account; "Noted by" is a blank line that stays off until the client confirms its title (PM answer D3).
export const MAX_ROWS = 5000;
export const MAX_DAYS = 366;
const LOG_ROLES = [ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF];
const ALLOWED = new Set(['from', 'to', 'person_id', 'office_id']);
const lower = (v) => (typeof v === 'string' ? v.toLowerCase() : v);
const validDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const days = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

export function parseMyLog(params, user, now = new Date()) {
  if (!LOG_ROLES.includes(user.role)) throw Errors.forbidden();
  if ([...params.keys()].some((key) => !ALLOWED.has(key))) throw Errors.validation('Select a valid date range.');
  // Another person's log, or another office's, is never available: 403, not a hint.
  if (params.get('person_id') && lower(params.get('person_id')) !== lower(user.id)) throw Errors.forbidden();
  if (params.get('office_id') && lower(params.get('office_id')) !== lower(user.officeId)) throw Errors.forbidden();
  if (!isUuid(user.id) || !isUuid(user.officeId)) throw Errors.forbidden();
  const from = params.get('from') ?? toManilaDate(now);
  const to = params.get('to') ?? from;
  if (validDate(from) && from > toManilaDate(now)) throw Errors.validation('Start date cannot be after today.', { from: 'Start date cannot be after today.' });
  if (validDate(to) && to > toManilaDate(now)) throw Errors.validation('End date cannot be after today.', { to: 'End date cannot be after today.' });
  if (!validDate(from) || !validDate(to) || from > to) throw Errors.validation('Select a valid date range.', { from: 'Select a valid date range.' });
  if (days(from, to) > MAX_DAYS) throw Errors.validation('Choose a period of one year or less.', { to: 'Choose a period of one year or less.' });
  return { personId: lower(user.id), officeId: lower(user.officeId), from, to };
}

// A transaction is in my log when I started it or I ended it (completed, cancelled or auto-closed by me). Client name, e-mail and
// reference are never selected. Sample (seeded) transactions are left out, as in the per-person report.
// recorded_at: when the entry was actually recorded. The transactions table has no creation column, so this is the stored
// time of the row's TRANSACTION_STARTED analytics event, written in the same database transaction as the new row (for a
// backdated transaction: the moment it was typed in, not its back-dated start). Rows recorded before that event existed
// have none and show "—".
export const MY_LOG_SQL = `SELECT t.tracking_no, t.service_name, t.status, t.outcome, t.started_at, t.ended_at, t.is_compliant, t.variance_minutes,
    t.elapsed_working_minutes, t.started_by, t.ended_by, t.standard_duration_days, t.standard_duration_hours, t.standard_duration_minutes,
    t.is_backdated,
    (SELECT min(o.created_at) FROM analytics_outbox o WHERE o.transaction_id = t.transaction_id AND o.event_type = 'TRANSACTION_STARTED') AS recorded_at
  FROM transactions t
  WHERE t.office_id = $1::uuid AND (t.started_by = $2::uuid OR t.ended_by = $2::uuid)
    AND ((t.started_at >= $3::timestamptz AND t.started_at < $4::timestamptz) OR (t.ended_at >= $3::timestamptz AND t.ended_at < $4::timestamptz))
    AND NOT (EXISTS (SELECT 1 FROM seeded_transactions s WHERE s.transaction_id = t.transaction_id)
      OR (t.tracking_no ~ '-9[0-9]{3}$' AND right(t.tracking_no, 4) <> '9000'))
  ORDER BY COALESCE(t.ended_at, t.started_at), t.transaction_id
  LIMIT ${MAX_ROWS + 1}`;

const hoursAndMinutes = (total) => (Number.isFinite(total) ? { hours: Math.floor(Math.round(total) / 60), minutes: Math.round(total) % 60 } : null);
const unitOf = (r) => (Number(r.standard_duration_days) > 0 ? 'days' : Number(r.standard_duration_hours) > 0 ? 'hours' : 'minutes');
const resultOf = (r) => {
  if (r.status !== 'COMPLETED') return null;
  if (r.is_compliant === true) return Number.isFinite(r.variance_minutes) && r.variance_minutes < 0 ? 'EARLY' : 'ON_TIME';
  return r.is_compliant === false ? 'LATE' : 'PENDING';
};
const stamp = (v) => (v ? toManilaDateTime(v).slice(0, 16) : null);

export async function readMyLog(db, user, params, { now = new Date(), env = process.env } = {}) {
  const q = parseMyLog(params, user, now);
  const end = new Date(`${q.to}T00:00:00+08:00`); end.setUTCDate(end.getUTCDate() + 1);
  const rows = await db.query(MY_LOG_SQL, [q.officeId, q.personId, `${q.from}T00:00:00+08:00`, end.toISOString()]);
  if (rows.length > MAX_ROWS) throw Errors.validation('This period has too many transactions for one log. Choose a shorter period.', { to: 'Choose a shorter period.' });
  const transactions = rows.map((r) => ({
    tracking_no: r.tracking_no, service_name: r.service_name,
    my_part: lower(r.started_by) === q.personId && lower(r.ended_by) === q.personId ? 'STARTED_AND_ENDED' : lower(r.started_by) === q.personId ? 'STARTED' : 'ENDED',
    status: r.status, outcome: r.outcome ?? null, created_manila: stamp(r.recorded_at), is_backdated: r.is_backdated === true,
    started_manila: stamp(r.started_at), ended_manila: stamp(r.ended_at),
    working_minutes: r.is_compliant === null || r.is_compliant === undefined ? null : r.elapsed_working_minutes ?? null,
    working_hours_minutes: r.is_compliant === null || r.is_compliant === undefined ? null : hoursAndMinutes(r.elapsed_working_minutes),
    standard_unit: unitOf(r), result: resultOf(r), variance_minutes: r.variance_minutes ?? null,
    variance_days: Number(r.standard_duration_days) > 0 && Number.isFinite(r.variance_minutes) && Number.isFinite(r.elapsed_working_minutes) && r.elapsed_working_minutes - r.variance_minutes > 0
      ? Math.round(10 * Math.abs(r.variance_minutes) / ((r.elapsed_working_minutes - r.variance_minutes) / Number(r.standard_duration_days))) / 10 : null,
  }));
  const count = (fn) => transactions.filter(fn).length;
  return {
    header: {
      office_id: q.officeId, from: q.from, to: q.to, generated_at: now.toISOString(),
      title: 'Transaction report',
      prepared_by: { name: user.fullName ?? null, role: user.role, role_label: ROLE_LABELS[user.role] },
      // PM D3: a blank line, title empty, off until the client confirms it. Switching it on is a setting (REPORT_NOTED_BY_ENABLED=true).
      noted_by: { enabled: env.REPORT_NOTED_BY_ENABLED === 'true', title: env.REPORT_NOTED_BY_ENABLED === 'true' ? (env.REPORT_NOTED_BY_TITLE?.trim() || null) : null },
    },
    totals: {
      transactions: transactions.length, started: count((t) => t.my_part !== 'ENDED'), ended: count((t) => t.my_part !== 'STARTED'),
      completed: count((t) => t.status === 'COMPLETED'), on_time: count((t) => t.result === 'ON_TIME'),
      early: count((t) => t.result === 'EARLY'), late: count((t) => t.result === 'LATE'),
      cancelled: count((t) => t.status === 'CANCELLED'), open: count((t) => t.status === 'IN_PROGRESS' || t.status === 'ON_HOLD'),
    },
    transactions,
    basis: 'Transactions I started or ended in the selected Manila dates (by start date and by end date). Working time excludes lunch breaks, holidays, non-working days and suspensions. Sample transactions are not included.',
  };
}
