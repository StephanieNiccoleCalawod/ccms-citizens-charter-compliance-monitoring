import { Errors, ROLES, assertOfficeAccess, calculation, isUuid, toManilaDate, toManilaDateTime } from 'ccms-shared';
import { resolveReportPeriod as resolveStandardReportPeriod } from './report-period.js';
import { resolveTermQuery } from '../analytics/term-period.js';
import { recentMonths } from '../insights/insights.js';
import { BOM, cell, usDate } from './csv.js';
import { loadNames } from './names.js';

// UAT-05: the detail report of ONE service in ONE office for a period: every completed transaction (number, time in, time out,
// working time, result), then the average per month. Computed when asked from analytics_transactions (nothing is stored), with the
// same rules as the KPI figures: results by Manila end date, only computed results count for times, early = on time with a negative
// variance. Rows are identified by the transaction number only: no client name, e-mail or student number is read or returned.
// Who: the Office Head (own office) and the Super Admin (any office). Staff and the Executive get 403.
export const MAX_ROWS = 20_000;
export const MONTH_CHOICES = Object.freeze([1, 3, 6]);

const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result);
const oneDecimal = (value) => Math.round(value * 10) / 10;
const average = (list) => (list.length ? oneDecimal(list.reduce((sum, v) => sum + v, 0) / list.length) : null);
const RESULT_LABEL = { EARLY: 'Early', ON_TIME: 'On time', LATE: 'Late', PENDING: 'Result not yet computed' };

function resultOf(row) {
  if (row.is_compliant === true) return Number.isFinite(row.variance_minutes) && row.variance_minutes < 0 ? 'EARLY' : 'ON_TIME';
  if (row.is_compliant === false) return 'LATE';
  return 'PENDING';
}

/** The transactions of the report, shaped for the screen. Pure. */
export function buildDetailRows(rows) {
  return rows.map((r) => {
    const result = resultOf(r);
    const measured = r.is_compliant !== null && r.is_compliant !== undefined && Number.isFinite(r.elapsed_working_minutes);
    const limit = measured && Number.isFinite(r.variance_minutes) ? r.elapsed_working_minutes - r.variance_minutes : null;
    // PM Q7: days only for a service whose own standard is in days, counted with the length of that service's own limit
    // (limit minutes / standard days). No fixed hours-per-day is assumed, because office hours differ.
    const days = Number(r.standard_days) > 0 && limit > 0 ? oneDecimal(r.elapsed_working_minutes / (limit / Number(r.standard_days))) : null;
    return {
      tracking_no: r.tracking_no,
      started_at: new Date(r.started_at).toISOString(), started_manila: toManilaDateTime(r.started_at).slice(0, 16),
      ended_at: new Date(r.ended_at).toISOString(), ended_manila: toManilaDateTime(r.ended_at).slice(0, 16),
      working_minutes: measured ? r.elapsed_working_minutes : null,
      working_days: measured ? days : null,
      limit_minutes: limit,
      result, result_label: RESULT_LABEL[result],
      _month: toManilaDate(r.ended_at).slice(0, 7), _measured: measured, _standard: standardOf(r),
    };
  });
}

/** The unit of the service's own standard, as the Charter states it: days, hours or minutes. */
function standardOf(row) {
  const days = Number(row.standard_days) || 0; const hours = Number(row.standard_hours) || 0; const minutes = Number(row.standard_minutes) || 0;
  const unit = days > 0 ? 'days' : hours > 0 ? 'hours' : 'minutes';
  return { unit, days, hours, minutes };
}

/** { hours, minutes } of a number of minutes, or null. */
export function hoursAndMinutes(total) {
  if (!Number.isFinite(total)) return null;
  const whole = Math.round(total);
  return { hours: Math.floor(whole / 60), minutes: whole % 60 };
}

const monthLabel = (key) => new Date(`${key}-01T00:00:00Z`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function figuresOf(rows) {
  const times = rows.filter((r) => r._measured).map((r) => r.working_minutes);
  const dayList = rows.filter((r) => r._measured && r.working_days !== null).map((r) => r.working_days);
  const unit = rows.at(-1)?._standard.unit ?? null;
  return {
    transactions: rows.length, measured: times.length,
    average_hours_minutes: hoursAndMinutes(average(times)),
    average_days: unit === 'days' ? average(dayList) : null,
    on_time: rows.filter((r) => r.result === 'ON_TIME' || r.result === 'EARLY').length,
    early: rows.filter((r) => r.result === 'EARLY').length,
    late: rows.filter((r) => r.result === 'LATE').length,
    average_minutes: average(times),
  };
}

/** One line for every calendar month from `from` to `to` (a month with no transactions is a line of zeros), and the overall line. */
export function buildMonthly(rows, { from, to }) {
  const months = [];
  for (let key = from.slice(0, 7); key <= to.slice(0, 7);) {
    months.push(key);
    const [y, m] = key.split('-').map(Number);
    key = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  }
  return {
    months: months.map((key) => ({ month: key, label: monthLabel(key), ...figuresOf(rows.filter((r) => r._month === key)) })),
    overall: figuresOf(rows),
  };
}

function resolveReportPeriod(searchParams, now) {
  const months = searchParams.get('months');
  if (months) {
    const count = /^\d+$/.test(months) ? Number(months) : NaN;
    if (!MONTH_CHOICES.includes(count)) throw Errors.validation('Choose 1, 3 or 6 months.', { months: 'Choose 1, 3 or 6 months.' });
    const list = recentMonths(now, count); // the months up to and including the current month (Manila)
    return { type: 'custom', from: list[0].from, to: list.at(-1).to, label: count === 1 ? 'This month' : `Last ${count} months` };
  }
  return null;
}

export async function getServiceDetail(db, actor, searchParams, { authorization, now = new Date(), env, fetchImpl } = {}) {
  if (actor.role !== ROLES.SUPER_ADMIN && actor.role !== ROLES.OFFICE_HEAD) throw Errors.forbidden();
  const officeId = (searchParams.get('office_id') || searchParams.get('officeId') || (actor.role === ROLES.OFFICE_HEAD ? actor.officeId : '') || '').toLowerCase();
  const serviceId = (searchParams.get('service_id') || searchParams.get('serviceId') || '').toLowerCase();
  if (!isUuid(officeId)) throw Errors.validation('Choose an office.', { office_id: 'Choose an office.' });
  if (!isUuid(serviceId)) throw Errors.validation('Choose a service.', { service_id: 'Choose a service.' });
  if (actor.role === ROLES.OFFICE_HEAD) assertOfficeAccess(actor, officeId);

  let period = resolveReportPeriod(searchParams, now);
  if (!period) {
    const { query, label } = await resolveTermQuery(searchParams, { authorization, env, fetchImpl });
    period = { ...resolveStandardReportPeriod(query, now, { term: Boolean(label) }), label };
  }
  if (period.to > toManilaDate(now)) period = { ...period, to: toManilaDate(now) };
  const found = rowsOf(await db.query(
    `SELECT tracking_no, started_at, ended_at, status, is_compliant, variance_minutes, elapsed_working_minutes,
            standard_days, standard_hours, standard_minutes
       FROM analytics_transactions
      WHERE office_id = $1::uuid AND service_id = $2::uuid AND status = 'COMPLETED'
        AND (outcome IS NULL OR outcome IN ('GRANTED', 'DISAPPROVED'))
        AND ended_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Manila') AND ended_at < (($4::date + 1)::timestamp AT TIME ZONE 'Asia/Manila')
      ORDER BY ended_at, transaction_id
      LIMIT ${MAX_ROWS + 1}`,
    [officeId, serviceId, period.from, period.to],
  ));
  if (found.length > MAX_ROWS) throw Errors.validation('This period has too many transactions for one report. Choose a shorter period.', { period: 'Choose a shorter period.' });
  const shaped = buildDetailRows(found);
  const monthly = buildMonthly(shaped, period);

  // Names are for the header only. Core being down never blocks the report; the header then says the name is unavailable.
  let officeName = null; let serviceName = null;
  try {
    const names = await loadNames({ officeId, authorization, env, fetchImpl });
    officeName = names.officeName ?? null;
    serviceName = names.services.get(serviceId) ?? null;
  } catch { /* header names only */ }

  const base = { from: period.from, to: period.to, at: now, source: 'analytics_transactions' };
  return {
    header: {
      office_id: officeId, office_name: officeName, service_id: serviceId, service_name: serviceName,
      period_label: period.label ?? null, from: period.from, to: period.to, generated_at: now.toISOString(),
      standard: shaped.length ? { ...shaped.at(-1)._standard } : null,
      time_basis: 'Working time: Manila working hours only; lunch breaks, holidays, non-working days and suspensions are not counted. Days, for a service whose standard is in days, are counted with the length of that service\'s own limit.',
    },
    transactions: shaped.map(({ _month, _measured, _standard, ...row }) => row),
    monthly: monthly.months, overall: monthly.overall,
    calculations: {
      transactions: calculation({ ...base, shows: 'Every completed transaction of this service in the period, one row each.',
        steps: ['Select completed transactions of this office and service whose end date (Manila) is in the period.', 'Show the transaction number, start and end time, working time, and whether it finished early, on time or late.', 'Early means on time with a negative variance.'],
        count: shaped.length, basis: 'Manila end date.', method: 'filter and list' }),
      monthly: calculation({ ...base, shows: 'For each month, the number of completed transactions and their average working time.',
        steps: ['Group the listed transactions by the Manila month of their end date.', 'Average the working minutes of the transactions with a computed result.', 'A month with no transactions shows zero and no average.'],
        count: monthly.overall.measured, basis: 'Manila end date.', method: 'sum of working minutes / count, per month' }),
      overall: calculation({ ...base, shows: 'The average working time of all listed transactions.',
        steps: ['Average the working minutes of all listed transactions with a computed result.', 'This is the same figure as the average processing time on the dashboard for this service and period.'],
        count: monthly.overall.measured, basis: 'Manila end date.', method: 'sum of working minutes / count' }),
    },
  };
}

export function serviceDetailFilename(report) {
  const clean = (v, fallback) => String(v ?? fallback).normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || fallback;
  const [y, m, d] = toManilaDate(report.header.generated_at).split('-');
  return `CCCMS_ServiceDetail_${clean(report.header.service_name, 'Service')}_${m}${d}${y}.csv`;
}

/** The same report as CSV (UTF-8 with a byte-order mark, dates MM/DD/YYYY): a header block, the transactions, then the months. */
const hm = (v) => (v ? `${v.hours} h ${v.minutes} min` : '');

export function serviceDetailToCsv(report) {
  const h = report.header;
  const name = (value, kind) => (value ? value : `${kind} name unavailable`);
  const lines = [
    ['Service detail report'], ['Office', name(h.office_name, 'Office')], ['Service', name(h.service_name, 'Service')],
    ['Period', h.period_label ?? ''], ['From', usDate(h.from)], ['To', usDate(h.to)], ['Date generated', usDate(toManilaDate(h.generated_at))], ['Time basis', h.time_basis], [],
    ['Transaction number', 'Time in (Manila)', 'Time out (Manila)', 'Working minutes', 'Working days (services with a standard in days)', 'Limit (working minutes)', 'Result'],
    ...report.transactions.map((t) => [t.tracking_no, t.started_manila, t.ended_manila, t.working_minutes, t.working_days, t.limit_minutes, t.result_label]),
    [],
    ['Month', 'Transactions', 'On time (of which early shown separately)', 'Of which finished early', 'Late', 'Average working minutes', 'Average (hours and minutes)', 'Average working days'],
    ...[...report.monthly.map((m) => [m.label, m]), ['All months', report.overall]].map(([label, m]) => [label, m.transactions, m.on_time, m.early, m.late, m.average_minutes, hm(m.average_hours_minutes), m.average_days]),
  ];
  return BOM + lines.map((line) => line.map(cell).join(',')).join('\r\n') + '\r\n';
}
