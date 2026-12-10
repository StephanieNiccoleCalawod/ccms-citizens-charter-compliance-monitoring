// UAT-03: the plain sentence for the "Start outside working hours" confirmation dialog. The service's 409
// OUTSIDE_WORKING_TIME answer (Operations working-time.js) carries details.reason: { code, description?,
// whole_day?, from?, until?, opening_time?, closing_time? }, with every time as 24-hour HH:MM. This mirrors the
// backend's own outsideHoursMessage() sentence-for-sentence, but formats every time for display (12-hour, via
// date-format.js) exactly where Decision C32 says that happens: at the moment of showing it, never before.
import { formatTimeRange } from './date-format.js';

export const DEFAULT_OUTSIDE_HOURS_MESSAGE = 'It is outside working hours. The time count starts at the next opening. Add anyway?';
const TAIL = ' The time count starts at the next opening. Add anyway?';

const clean = (value) => (typeof value === 'string' ? value.trim().slice(0, 200) : '');

/**
 * reason -> the dialog sentence, or the old fixed sentence when the reason is missing, has an unrecognized code, or
 * is missing the times a code needs to make sense (an older Core deployment, or a malformed answer).
 */
export function outsideHoursMessage(reason) {
  switch (reason?.code) {
    case 'NON_WORKING_DAY':
      return `Today is not a working day for this office.${TAIL}`;
    case 'HOLIDAY': {
      const name = clean(reason.description);
      return `Today is a holiday${name ? ` (${name})` : ''}.${TAIL}`;
    }
    case 'SUSPENSION': {
      const name = clean(reason.description);
      const tag = name ? ` (${name})` : '';
      if (reason.whole_day === false && reason.from && reason.until) {
        const range = formatTimeRange(reason.from, reason.until);
        if (!range) return DEFAULT_OUTSIDE_HOURS_MESSAGE;
        return `Work is suspended from ${range}${tag}.${TAIL}`;
      }
      return `Work is suspended today${tag}.${TAIL}`;
    }
    case 'LUNCH_BREAK': {
      const range = formatTimeRange(reason.from, reason.until);
      return range ? `The office is on its lunch break (${range}).${TAIL}` : DEFAULT_OUTSIDE_HOURS_MESSAGE;
    }
    case 'OUTSIDE_OFFICE_HOURS': {
      const range = formatTimeRange(reason.opening_time, reason.closing_time);
      return range ? `The office is open from ${range}.${TAIL}` : DEFAULT_OUTSIDE_HOURS_MESSAGE;
    }
    default:
      return DEFAULT_OUTSIDE_HOURS_MESSAGE;
  }
}

// DEF-08: the form asks about working time before it sends, so outside hours is one dialog, not a confirm and then a 409.
// These mirror Operations' checkWorkingTime(): Manila date and minute, Core's working intervals (lunch and part-day
// suspensions already cut out), opening minute counts, closing minute does not. The server still checks on the POST.
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** now (ms) -> { date: 'YYYY-MM-DD', time: 'HH:MM' } in Asia/Manila. */
export function manilaClock(now = Date.now()) {
  const iso = new Date(now + MANILA_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** Core's is-working-day answer + 'HH:MM' -> { inside, reason }. Throws on an answer it cannot read. */
export function workingTimeAt(day, time) {
  if (!day || typeof day.is_working_day !== 'boolean') throw new Error('Unreadable working-day answer');
  const reason = day.reason && typeof day.reason.code === 'string' ? day.reason : null;
  if (!day.is_working_day) return { inside: false, reason };
  const intervals = Array.isArray(day.working_intervals) ? day.working_intervals : [day.window];
  const minute = minutesOf(time);
  const inside = intervals.some((w) => w && typeof w.opening_time === 'string' && typeof w.closing_time === 'string'
    && minute >= minutesOf(w.opening_time) && minute < minutesOf(w.closing_time));
  return { inside, reason };
}
