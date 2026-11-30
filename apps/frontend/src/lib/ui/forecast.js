// S8-47 / S8-48: what the Expected requests section says, built only from the forecast the service sent. Nothing is estimated here:
// the headline adds up the forecast points the service already gave, the day cards show those points, and the table lists the
// expected days first, followed by Today and the recorded days (newest first).
import { formatDate, formatDateAxis, formatDateLong } from './date-format.js';

export const FORECAST_NOT_ENOUGH = 'Not enough history yet';
export const FORECAST_CLOSED = 'Office closed';
export const TABLE_PAGE = 25;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const whole = (value) => (isNumber(value) ? Math.round(value) : null);

function dayOfWeek(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '');
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay() : null;
}

function addDays(date, days) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

const rows = (run) => (Array.isArray(run?.forecast) ? run.forecast.filter((f) => f && dayOfWeek(f.date) !== null) : []);

/** False when every expected day rounds to zero or history has too little real activity to show numbers. */
export function hasEnoughForecastActivity(run) {
  if (!run || run.status !== 'SUCCESS') return false;
  const list = rows(run);
  if (list.length === 0) return false;
  if (list.every((f) => (whole(f.point) ?? 0) <= 0)) return false;
  const hist = Array.isArray(run.history) ? run.history : [];
  const nonZeroDays = hist.filter((h) => Number(h?.count) > 0).length;
  const totalRequests = hist.reduce((sum, h) => sum + (Number(h?.count) || 0), 0);
  if (hist.length >= 10 && nonZeroDays < 5 && totalRequests < 15) return false;
  return true;
}

/**
 * The headline above the chart: 'About 64 requests in total over the next 5 working days (likely 50 to 78), 11/24/2026 – 12/01/2026.'
 * null when there is no usable forecast. The totals are the sums of the forecast points and of their likely ranges.
 */
export function forecastHeadline(run) {
  if (!hasEnoughForecastActivity(run)) return null;
  const list = rows(run);
  const total = list.reduce((sum, f) => sum + (isNumber(f.point) ? f.point : 0), 0);
  const hasRange = list.every((f) => isNumber(f.lower) && isNumber(f.upper));
  const low = hasRange ? list.reduce((sum, f) => sum + f.lower, 0) : null;
  const high = hasRange ? list.reduce((sum, f) => sum + f.upper, 0) : null;
  const horizon = list.length;
  const firstDate = formatDate(list[0].date);
  const lastDate = formatDate(list.at(-1).date);
  const period = firstDate === lastDate ? firstDate : `${firstDate} – ${lastDate}`;
  const range = hasRange ? ` (likely ${whole(low)} to ${whole(high)})` : '';
  return {
    total: whole(total),
    low: whole(low),
    high: whole(high),
    horizon,
    period,
    text: `About ${whole(total)} requests in total over the next ${horizon} working ${horizon === 1 ? 'day' : 'days'}${range}, ${period}.`,
  };
}

/**
 * The day cards: one per forecast working day (weekday, MM/DD/YYYY date, expected count), plus a closed card for each
 * weekday between the first and last forecast day that the calendar left out (a holiday or a suspension of work).
 */
export function forecastDayCards(run) {
  const list = rows(run);
  if (list.length === 0) return [];
  const byDate = new Map(list.map((f) => [f.date, f]));
  const cards = [];
  for (let date = list[0].date; date <= list.at(-1).date; date = addDays(date, 1)) {
    const dow = dayOfWeek(date);
    const f = byDate.get(date);
    if (f) cards.push({ date, weekday: WEEKDAYS[dow], dateText: formatDate(date), closed: false, expected: whole(f.point), lower: whole(f.lower), upper: whole(f.upper) });
    else if (dow >= 1 && dow <= 5) cards.push({ date, weekday: WEEKDAYS[dow], dateText: formatDate(date), closed: true, expected: null, lower: null, upper: null });
  }
  return cards;
}

/** Accuracy metrics (MAE) are hidden in the UI per D8-09 / A6 Q1a. */
export function accuracyLine(_run) {
  return null;
}

/** The message when the forecast cannot be shown yet, in words with the real numbers. null when a usable forecast exists. */
export function notEnoughHistoryMessage(run) {
  if (!run) return null;
  if (run.status === 'SUCCESS') {
    if (hasEnoughForecastActivity(run)) return null;
    const hist = Array.isArray(run.history) ? run.history : [];
    const nonZero = hist.filter((h) => Number(h?.count) > 0).length;
    return hist.length > 0
      ? `Not enough request activity yet to estimate. The office has ${hist.length} working ${hist.length === 1 ? 'day' : 'days'} of records, with requests on ${nonZero} ${nonZero === 1 ? 'day' : 'days'}.`
      : 'Not enough request activity yet to estimate.';
  }
  if (run.status === 'NOT_ENOUGH_HISTORY') {
    const days = Number(run.historyWorkingDays) || 0;
    return `${FORECAST_NOT_ENOUGH}. A forecast needs at least 20 working days of requests${days > 0 ? `; ${days} ${days === 1 ? 'day is' : 'days are'} recorded so far` : ''}.`;
  }
  if (run.status === 'TOO_FEW') return `${FORECAST_NOT_ENOUGH} for this service. A service forecast needs at least 40 requests on record.`;
  return null;
}

/**
 * Expected (estimate) days first, then recorded working days newest first, for the table and CSV:
 * { date, dateText, kind: 'Estimate' | 'Recorded', actual, expected, range }.
 */
export function forecastTableRows(run) {
  const future = rows(run).map((f) => ({
    date: f.date,
    dateText: formatDate(f.date),
    kind: 'Estimate',
    actual: null,
    expected: whole(f.point),
    range: isNumber(f.lower) && isNumber(f.upper) ? `${whole(f.lower)}–${whole(f.upper)}` : '',
  }));
  const history = (Array.isArray(run?.history) ? run.history : [])
    .filter((h) => h && dayOfWeek(h.date) !== null)
    .reverse()
    .map((h) => ({
      date: h.date,
      dateText: formatDate(h.date),
      kind: 'Recorded',
      actual: isNumber(h.count) ? h.count : null,
      expected: null,
      range: '',
    }));
  return [...future, ...history];
}

const csvCell = (value) => {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** The same rows as the table, as CSV: plain column names, dates MM/DD/YYYY, one header row, UTF-8 with a byte-order mark. */
export function forecastCsv(run) {
  const header = ['Date', 'Actual requests', 'Expected requests', 'Likely range', 'Type'];
  const lines = forecastTableRows(run).map((r) => [formatDate(r.date), r.actual ?? '', r.expected ?? '', r.range, r.kind]);
  return `﻿${[header, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** The chart's points: recorded days then expected days, with the axis label ('Nov 24') and the full date for the tooltip. */
export function forecastChartData(run) {
  const history = (Array.isArray(run?.history) ? run.history : []).map((h) => ({
    date: h.date, label: formatDateAxis(h.date), fullDate: formatDateLong(h.date), actual: h.count, forecast: null, lower: null, upper: null,
  }));
  const future = rows(run).map((f) => ({
    date: f.date, label: formatDateAxis(f.date), fullDate: formatDateLong(f.date), actual: null, forecast: f.point, lower: f.lower, upper: f.upper,
  }));
  return [...history, ...future];
}

/** The file name of the table download. */
export function forecastCsvName(officeName, today) {
  const clean = String(officeName || 'All_offices').trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'All_offices';
  const day = formatDate(today).replaceAll('/', '');
  return `CCCMS_Expected_Requests_${clean}${day ? `_${day}` : ''}.csv`;
}
