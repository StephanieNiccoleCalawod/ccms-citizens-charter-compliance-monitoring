import { apiFetch } from '../auth/session.js';
import { manilaClock, workingTimeAt } from '../ui/working-time.js';

// DEF-08: is it working time for this office right now? Core's own answer (/api/calendar/is-working-day reaches Core's
// /api/is-working-day; any signed-in role may ask, Office Head / Staff only about their own office).
// -> { inside, reason }. Throws when Core cannot be reached; the caller then falls back to the plain confirm.
export async function checkWorkingNow(officeId, { fetcher = apiFetch, now = Date.now() } = {}) {
  const { date, time } = manilaClock(now);
  const params = new URLSearchParams({ date, officeId, includeIntervals: 'true', time });
  return workingTimeAt(await fetcher(`/api/calendar/is-working-day?${params}`), time);
}
