// The academic terms for the period selectors (S8-64): GET /api/calendar/terms/sms (the Syllabus Management System copy) and, when SMS
// is off, GET /api/calendar/terms (the local list). A failure gives no terms, so the selector greys the choices out instead of breaking.
import { apiFetch } from '../auth/session.js';
import { parseTerms } from '../ui/term-period.js';

async function fetchTerms(fetcher) {
  const sms = await fetcher('/api/calendar/terms/sms', { background: true });
  if (sms?.enabled) return sms.state === 'OK' ? parseTerms(sms) : [];
  return parseTerms(await fetcher('/api/calendar/terms', { background: true }));
}

export async function loadTerms(fetcher = apiFetch) {
  try {
    return await fetchTerms(fetcher);
  } catch {
    return [];
  }
}

/** Like loadTerms, but tells a genuine fetch failure apart from "no terms configured yet" - the Academic term
 * period picker (AcademicTermSelect.js) shows these as two different states, loading/empty/error. */
export async function loadTermsResult(fetcher = apiFetch) {
  try {
    return { terms: await fetchTerms(fetcher), error: false };
  } catch {
    return { terms: [], error: true };
  }
}
