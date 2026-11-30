// S8-46: the words of the "How is this calculated?" panel. Display only: it reads the `calculations` entries the services send
// (what_it_shows, how_it_is_computed, data_used, method, parameters, last_run_at) and never calculates a figure itself.
// Model names (Holt-Winters, logistic regression, IQR) are allowed here, inside the panel, and nowhere else on the screen.
import { formatDate, formatDateTime } from './date-format.js';

export const CALCULATION_TITLE = 'How is this worked out?';
export const CALCULATION_UNAVAILABLE = 'The explanation for this figure is not available yet.';

const SOURCES = Object.freeze({
  analytics_transactions: 'Completed and open transactions kept for analytics',
  forecast_runs: 'The saved request forecast',
  late_risk_runs: 'The saved chance-of-finishing-late model',
  late_risk_score_cache: 'The last saved chance-of-finishing-late scores',
  ratings: 'Ratings submitted with a rating code',
});

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const isCount = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

function screenPeriodRange(from, to) {
  const a = formatDate(from);
  const b = formatDate(to);
  if (!a && !b) return '';
  if (!a || !b || a === b) return a || b;
  return `${a} – ${b}`;
}

function plainSummaryFor({ shows, steps, method, source }) {
  const stepsText = steps.join(' ');
  if (source === 'forecast_runs' || /holt|naive|forecast|seasonal/i.test(method) || /holt-winters|seasonal naive/i.test(stepsText)) {
    return {
      plainHow: 'We look at how many requests came in on each past working day, compare two simple projection methods on the last 5 working days, and use the closer one to estimate the upcoming working days. The likely range is where about 8 in 10 days are expected to fall. An office needs at least 20 working days of records (and a service at least 40 requests) before an estimate is shown.',
      example: null,
    };
  }
  if (/on_time\s*\//i.test(method) || /\bon[- ]time\b|\bjudged\b|\bcompliance\b/i.test(shows)) {
    return {
      plainHow: 'We count transactions completed on time and transactions completed late (including transactions closed automatically because the client did not claim the result). Cancelled and still-open transactions are left out. On-time transactions divided by all counted transactions, times 100.',
      example: 'Example: 35 of 39 completed on time = 89.7%.',
    };
  }
  if (source === 'late_risk_runs' || source === 'late_risk_score_cache') {
    return {
      plainHow: "For each open transaction we check how much of its Citizen's Charter time limit is already used, the service type, office workload, hold state, and day of the week to group it into Low, Medium, or High chance of finishing late. Working time counts office hours only; weekends and holidays are skipped.",
      example: null,
    };
  }
  if (/\bopen\b|\bpending\b|\bin progress\b|\bon hold\b/i.test(shows) && source === 'analytics_transactions') {
    return {
      plainHow: 'We count transactions that are currently in progress or on hold right now. Completed, cancelled, and auto-closed transactions are excluded.',
      example: null,
    };
  }
  if (/unusual|\biqr\b|far longer/i.test(`${shows} ${method} ${stepsText}`)) {
    return {
      plainHow: 'For services with at least 20 completed transactions, we compare each completed transaction against the usual spread of working times for that service and list the ones far above the usual range.',
      example: null,
    };
  }
  if (/charter|90th|p90|percentile|late[- ]rate/i.test(`${shows} ${method}`)) {
    return {
      plainHow: 'We measure the working time completed transactions took for each service. "9 in 10 finish within" is the working time that 9 out of 10 completed transactions stayed under (judged after at least 20 completed transactions).',
      example: null,
    };
  }
  return { plainHow: null, example: null };
}

/** 'minimum_cell_completed' -> 'Minimum cell completed'. */
export function parameterLabel(key) {
  const words = String(key ?? '').replaceAll('_', ' ').replace(/\s+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

function parameterValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value.toLocaleString('en-PH');
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return null; // objects, arrays, null: not printed
}

/**
 * What the panel shows for one `calculations` entry, or null when the entry is missing or unusable.
 * { shows, steps, data: [{ label, value }], method, parameters: [{ label, value }], lastRun }
 */
export function calculationView(calc) {
  if (!calc || typeof calc !== 'object') return null;
  const shows = text(calc.what_it_shows);
  const steps = Array.isArray(calc.how_it_is_computed) ? calc.how_it_is_computed.map(text).filter(Boolean) : [];
  if (!shows && steps.length === 0) return null;

  const used = calc.data_used && typeof calc.data_used === 'object' ? calc.data_used : {};
  const data = [];
  data.push({ label: 'Records used', value: isCount(used.record_count) ? used.record_count.toLocaleString('en-PH') : 'Not counted for this figure' });
  const period = screenPeriodRange(used.period_from, used.period_to);
  data.push({ label: 'Dates', value: period || 'No dates recorded' });
  if (text(used.date_basis)) {
    data.push({
      label: 'Dates are based on',
      value: text(used.date_basis).replace(/\bAsia\/Manila\b/gi, 'Philippine time').replace(/\bManila\b/gi, 'Philippine time'),
    });
  }
  if (text(used.source)) data.push({ label: 'Records come from', value: SOURCES[used.source] ?? parameterLabel(used.source) });

  const parameters = Object.entries(calc.parameters && typeof calc.parameters === 'object' ? calc.parameters : {})
    .map(([key, value]) => ({ label: parameterLabel(key), value: parameterValue(value) }))
    .filter((p) => p.label && p.value !== null);

  const method = text(calc.method);
  const { plainHow, example } = plainSummaryFor({ shows, steps, method, source: text(used.source) });
  const plainShows = shows
    .replace(/\bjudged requests\b/gi, 'counted transactions')
    .replace(/\bjudged transactions\b/gi, 'counted transactions')
    .replace(/\bSLA\b/g, 'Charter time limit');

  return {
    shows,
    plainShows,
    plainHow,
    example,
    steps,
    data,
    method,
    parameters,
    lastRun: formatDateTime(calc.last_run_at),
  };
}

/** The entry for one Charter/late-rate cell, found by office and service in a list of per-cell entries. */
export function findCellCalculation(list, officeId, serviceId) {
  if (!Array.isArray(list)) return null;
  return list.find((c) => c?.office_id === officeId && c?.service_id === serviceId) ?? null;
}

/** The entry for one service or office group in a list of { service_id | office_id, calculations } rows. */
export function findGroupCalculation(list, key, id, name) {
  if (!Array.isArray(list)) return null;
  const row = list.find((c) => c?.[key] === id);
  return row?.calculations?.[name] ?? null;
}

/**
 * One explanation for a chart made of many parts (months, offices, cells): the first part's words, the records of all parts added
 * together and the whole period from the earliest start to the latest end. Parts without a count add nothing. null when no part has an explanation.
 */
export function combineCalculations(list) {
  const parts = (Array.isArray(list) ? list : []).filter((c) => c && typeof c === 'object' && c.data_used);
  if (parts.length === 0) return null;
  const counts = parts.map((c) => c.data_used.record_count).filter(isCount);
  const froms = parts.map((c) => c.data_used.period_from).filter(Boolean).sort();
  const tos = parts.map((c) => c.data_used.period_to).filter(Boolean).sort();
  const first = parts[0];
  return {
    ...first,
    data_used: {
      ...first.data_used,
      record_count: counts.length ? counts.reduce((sum, n) => sum + n, 0) : null,
      period_from: froms[0] ?? null,
      period_to: tos.at(-1) ?? null,
    },
  };
}
