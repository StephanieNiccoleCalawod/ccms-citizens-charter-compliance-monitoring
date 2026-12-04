import { todayManila } from '../api/calendar.js';
import { formatDate } from './date-format.js';

export function reportDateErrors({ from, to, today = todayManila() }) {
  const errors = {};
  if (!from) errors.from = 'Choose a start date.';
  else if (!formatDate(from)) errors.from = 'Choose a valid start date.';
  else if (from > today) errors.from = 'Start date cannot be after today.';
  if (!to) errors.to = 'Choose an end date.';
  else if (!formatDate(to)) errors.to = 'Choose a valid end date.';
  else if (to > today) errors.to = 'End date cannot be after today.';
  if (from && to && !errors.from && !errors.to && from > to) errors.from = 'The start date must be on or before the end date.';
  return errors;
}

export function effectiveReportRange(range, today = todayManila()) {
  if (!range?.from || !range?.to) return null;
  return { from: range.from, to: range.to > today ? today : range.to, shortened: range.from <= today && range.to > today };
}
