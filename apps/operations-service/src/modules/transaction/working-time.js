import { Errors, toManilaDateTime } from 'ccms-shared';
import { CoreRejectedError, CoreUnavailableError } from './core-client.js';
import { MSG } from './constants.js';

const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * CC051: is this instant (Asia/Manila) inside working time for the office? Core knows the schedule, holidays, suspensions and
 * non-working weekdays. Its working intervals exclude lunch and part-day suspensions.
 * The opening time counts, the closing time does not.
 * UAT-03: also returns Core's reason (when Core sends one) so the warning can say why.
 */
export async function checkWorkingTime(core, { officeId, at }) {
  const [date, clock] = toManilaDateTime(at).split(' ');
  const hhmm = clock.slice(0, 5);
  const day = await core.isWorkingDay(date, officeId, { includeIntervals: true, time: hhmm });
  const reason = day.reason && typeof day.reason.code === 'string' ? day.reason : null;
  if (!day.is_working_day) return { inside: false, reason };
  const minute = minutesOf(hhmm);
  // Older Core deployments return only the opening/closing window.
  const intervals = day.working_intervals ?? [day.window];
  return { inside: intervals.some(({ opening_time, closing_time }) => minute >= minutesOf(opening_time) && minute < minutesOf(closing_time)), reason };
}

export async function isWithinWorkingTime(core, args) {
  return (await checkWorkingTime(core, args)).inside;
}

const clean = (value) => String(value ?? '').trim().slice(0, 200);

/** UAT-03: the plain sentence for the confirmation dialog. No reason (older Core): the old sentence. */
export function outsideHoursMessage(reason) {
  const tail = ' The time count starts at the next opening. Start anyway?';
  switch (reason?.code) {
    case 'NON_WORKING_DAY': return `Today is not a working day for this office.${tail}`;
    case 'HOLIDAY': return `Today is a holiday${clean(reason.description) ? ` (${clean(reason.description)})` : ''}.${tail}`;
    case 'SUSPENSION': {
      const name = clean(reason.description) ? ` (${clean(reason.description)})` : '';
      return reason.whole_day === false && reason.from && reason.until
        ? `Work is suspended from ${reason.from} to ${reason.until}${name}.${tail}`
        : `Work is suspended today${name}.${tail}`;
    }
    case 'LUNCH_BREAK': return `The office is on its lunch break (${reason.from} to ${reason.until}).${tail}`;
    case 'OUTSIDE_OFFICE_HOURS': return `The office is open from ${reason.opening_time} to ${reason.closing_time}.${tail}`;
    default: return MSG.OUTSIDE_HOURS;
  }
}

/**
 * Returns true when the Start is outside working time and was confirmed (the row is then flagged), false when it is inside.
 * Outside and not confirmed: 409 OUTSIDE_WORKING_TIME and nothing is created. Core unreachable: 503, the same rule as the
 * standard lookup (B13), nothing is saved.
 */
export async function assertWorkingTimeOrConfirmed(core, { officeId, at, confirmed }) {
  let result;
  try {
    result = await checkWorkingTime(core, { officeId, at });
  } catch (err) {
    if (err instanceof CoreUnavailableError || err instanceof CoreRejectedError) throw Errors.unavailable(MSG.CALENDAR_START_DOWN, 'CALENDAR_UNAVAILABLE');
    throw err;
  }
  if (result.inside) return false;
  if (!confirmed) throw Errors.conflict(outsideHoursMessage(result.reason), 'OUTSIDE_WORKING_TIME', result.reason ? { reason: result.reason } : null);
  return true;
}
