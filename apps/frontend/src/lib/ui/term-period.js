// S8-64: choose a Dashboard, Home or Report period by academic term. The terms are the read-only copy Core keeps of
// what SMS sends. A choice is one string in the period selector ("term:2026-1S"); the server turns it into the
// term's start and end dates, so the figures equal the same dates chosen as a custom range.
// School year was removed from every report period dropdown (Reports-module plan, decision 8); the "year:" choice
// below is intentionally gone - an old saved report that still carries a school-year period_label still reads and
// prints correctly (periodSentence in reports.js just shows that label as plain text, no "year:" parsing involved).
import { formatDateRange } from './date-format.js';

export const TERMS_NOT_AVAILABLE = 'Academic terms are not available yet. They come from the Academic Compliance and Monitoring System.';
const TERM = 'term:';
export const TERM_PREFIX = TERM;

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

// Dashboard period picker: a short name for the closed control, the full name in the list, and the dates on their own row.
// Everything comes from the term data (SMS); nothing about a year, semester or date is written here.
const dash = (s) => s.replace(/(\d{4})\s*[-–]\s*(\d{4})/g, '$1–$2');
const yearIn = (s) => s?.match(/\d{4}\s*[-–]\s*\d{4}/)?.[0] ?? null;
const SEMESTER = [
  [/\b(first|1st)\s+sem(ester)?\b/i, '1st Sem'],
  [/\b(second|2nd)\s+sem(ester)?\b/i, '2nd Sem'],
  [/\b(third|3rd)\s+sem(ester)?\b/i, '3rd Sem'],
  [/\b(summer|mid-?year)(\s+term)?\b/i, 'Summer'],
];

/** 'A.Y. 2026–2027 First Semester' (the name, plus the school year only when the name does not already carry it). */
export function termFullLabel(t) {
  if (!t) return '';
  const name = dash(t.name ?? t.code ?? '');
  return t.schoolYear && !yearIn(name) ? `${name} (School Year ${dash(t.schoolYear)})` : name;
}

/** 'A.Y. 2026–2027 · 1st Sem'; falls back to the full label when the name has no recognisable term word. */
export function termShortLabel(t) {
  if (!t) return '';
  const name = t.name ?? t.code ?? '';
  const year = yearIn(name) ?? t.schoolYear;
  const sem = SEMESTER.find(([re]) => re.test(name))?.[1];
  if (!sem) return termFullLabel(t);
  return year ? `A.Y. ${dash(year)} · ${sem}` : sem;
}

/** The term a selector value points at, or null. */
export const termOf = (value, terms) => (isTermChoice(value) ? terms.find((x) => x.code === value.slice(TERM.length)) ?? null : null);

/**
 * { short, full, range } for any period selector value: a term (from its own dates), or a preset such as 'half_year'
 * (its name from `presets`, its dates from `range` = { from, to } the caller resolved, e.g. the server's answer).
 */
export function periodSummary(value, { terms = [], presets = [], range = null } = {}) {
  const t = termOf(value, terms);
  if (t) return { short: termShortLabel(t), full: termFullLabel(t), range: formatDateRange(t.from, t.to) };
  const name = presets.find(([v]) => v === value)?.[1] ?? '';
  return { short: name, full: name, range: range?.from && range?.to ? formatDateRange(range.from, range.to) : '' };
}
