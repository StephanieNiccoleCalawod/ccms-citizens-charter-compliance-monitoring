import { Errors, toManilaDate } from 'ccms-shared';
import { resolvePeriod } from '../analytics/period.js';

/** Report-only cutoff; dashboard period semantics remain unchanged. */
export function resolveReportPeriod(query, now = new Date(), { term = false } = {}) {
  const get = (key) => (typeof query?.get === 'function' ? query.get(key) : query?.[key]) || undefined;
  const today = toManilaDate(now);
  const from = get('from');
  const to = get('to');
  const anchor = get('date');
  const type = get('period') ?? get('period_type') ?? 'half_year';
  if (term && from && from > today) throw Errors.validation('This academic term has not started yet.', { term: 'This academic term has not started yet.' });
  if (!term && ((anchor && anchor > today) || (from && from > today))) throw Errors.validation('Start date cannot be after today.', { from: 'Start date cannot be after today.' });
  if (!term && (type === 'custom' || (!get('period') && !get('period_type') && from)) && to && to > today) {
    throw Errors.validation('End date cannot be after today.', { to: 'End date cannot be after today.' });
  }
  const input = term && to && to > today ? { ...Object.fromEntries(typeof query?.entries === 'function' ? query.entries() : Object.entries(query)), to: today } : query;
  const period = resolvePeriod(input, now);
  if (period.from > today) throw Errors.validation('Start date cannot be after today.', { from: 'Start date cannot be after today.' });
  return { ...period, to: period.to > today ? today : period.to };
}
