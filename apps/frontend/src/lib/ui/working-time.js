// UAT-03: the plain sentence for the "Start outside working hours" confirmation dialog. The service's 409
// OUTSIDE_WORKING_TIME answer (Operations working-time.js) carries details.reason: { code, description?,
// whole_day?, from?, until?, opening_time?, closing_time? }, with every time as 24-hour HH:MM. This mirrors the
// backend's own outsideHoursMessage() sentence-for-sentence, but formats every time for display (12-hour, via
// date-format.js) exactly where Decision C32 says that happens: at the moment of showing it, never before.
import { formatTimeRange } from './date-format.js';

export const DEFAULT_OUTSIDE_HOURS_MESSAGE = 'It is outside working hours. The time count starts at the next opening. Start anyway?';
const TAIL = ' The time count starts at the next opening. Start anyway?';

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
