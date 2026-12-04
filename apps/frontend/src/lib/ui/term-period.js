// S8-64: choose a Dashboard, Home or Report period by academic term. The terms are the read-only copy Core keeps of
// what SMS sends. A choice is one string in the period selector ("term:2026-1S"); the server turns it into the
// term's start and end dates, so the figures equal the same dates chosen as a custom range.
// School year was removed from every report period dropdown (Reports-module plan, decision 8); the "year:" choice
// below is intentionally gone - an old saved report that still carries a school-year period_label still reads and
// prints correctly (periodSentence in reports.js just shows that label as plain text, no "year:" parsing involved).
import { formatDateRange } from './date-format.js';

export const TERMS_NOT_AVAILABLE = 'Academic terms are not available yet. They come from the Academic Compliance and Monitoring System.';
const TERM = 'term:';

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Terms with usable dates from Core's answer (the SMS list when it is on, otherwise the local list). */
export function parseTerms(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  return items.map((t) => ({
    code: text(t.term_code) ?? text(t.term_id),
    name: text(t.term_name) ?? text(t.term_code),
    schoolYear: text(t.academic_year),
    from: text(t.start_date)?.slice(0, 10) ?? null,
    to: text(t.end_date)?.slice(0, 10) ?? null,
  })).filter((t) => t.code && t.from && t.to && t.from <= t.to)
    .sort((a, b) => b.from.localeCompare(a.from));
}

/** { terms: [{value,label}] } for a term <select>. */
export function termChoices(terms) {
  return {
    terms: terms.map((t) => ({ value: `${TERM}${t.code}`, label: t.schoolYear ? `${t.name} (School Year ${t.schoolYear})` : t.name })),
  };
}

export const isTermChoice = (value) => typeof value === 'string' && value.startsWith(TERM);

/** The query parts for a period selector value: { period } for the usual ones, { term } for a chosen term. */
export function periodParams(value) {
  if (typeof value === 'string' && value.startsWith(TERM)) return { term: value.slice(TERM.length) };
  return { period: value };
}

/** '1st Semester, School Year 2026–2027 (August 17 – December 2, 2026)', or null when the choice is not a term. */
export function termPeriodText(value, terms, effectiveTo) {
  if (!isTermChoice(value)) return null;
  const t = terms.find((x) => x.code === value.slice(TERM.length));
  if (!t) return null;
  return `${t.name}${t.schoolYear ? `, School Year ${t.schoolYear.replace('-', '–')}` : ''} (${formatDateRange(t.from, effectiveTo ?? t.to)})`;
}
