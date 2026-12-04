// Rating rules (CC057). The server checks everything again; this only catches mistakes before the call.
export const STAR_VALUES = Object.freeze([1, 2, 3, 4, 5]);
export const STAR_LABEL = Object.freeze({ 1: 'Very poor', 2: 'Poor', 3: 'Fair', 4: 'Good', 5: 'Excellent' });
export const CODE_LENGTH = 12;
export const CODE_CHARS = /^[A-HJ-KM-NP-Z2-9]+$/;

/** What the citizen typed, tidied: upper case, no spaces or dashes, at most 12 characters. */
export const cleanCode = (value) => String(value ?? '').toUpperCase().replace(/[\s-]/g, '').slice(0, CODE_LENGTH);
/** Shown as XXXX-XXXX-XXXX while typing. */
export const showCode = (value) => cleanCode(value).replace(/(.{4})(?=.)/g, '$1-');

export function ratingErrors({ code, stars }) {
  const errors = {};
  const clean = cleanCode(code);
  if (clean.length !== CODE_LENGTH || !CODE_CHARS.test(clean)) errors.code = 'Enter the 12-character rating code.';
  if (!STAR_VALUES.includes(stars)) errors.stars = 'Choose 1 to 5 stars.';
  return errors;
}

export function ratingFailure(error) {
  if (error?.status === 409) return 'This code is not valid or has already been used.';
  if (error?.status === 429) return error.message;
  return error?.message || 'Something went wrong. Please try again in a few minutes.';
}

export const averageText = (average) => (average === null || average === undefined ? '–' : `${Number(average).toFixed(2)} / 5`);

/**
 * The rating summary narrowed to the report's own service (an Office Head's named-service report). The summary endpoint
 * is per office and period; with a service, only its row is kept and the total is recomputed from it, the same
 * count-weighted way the server computes the all-services total. No service: the summary as it is.
 */
export function ratingsForService(data, serviceId) {
  if (!data || !serviceId) return data;
  const items = (data.items ?? []).filter((i) => String(i.service_id).toLowerCase() === String(serviceId).toLowerCase());
  const total = items.reduce((n, i) => n + (Number(i.count) || 0), 0);
  const average = total ? Math.round((items.reduce((sum, i) => sum + Number(i.average) * Number(i.count), 0) / total) * 100) / 100 : null;
  return { ...data, items, total_count: total, average };
}

/**
 * The 1–5 star average shown on a 10-point scale for the printed report: times two, one decimal (4.3 → "8.6").
 * The citizen rating form stays on its 1–5 scale; this is display only. It is an average rating, not a satisfaction rate.
 */
export const tenPointScore = (average) => {
  const n = Number(average);
  return average === null || average === undefined || !Number.isFinite(n) ? null : (Math.round(n * 20) / 10).toFixed(1);
};

/**
 * The printed Office Report's one line about service ratings, in parts so the score alone can be bold:
 * `{ lead, score, rest }`. The ratings themselves are read for the report's office, service and period by the caller.
 */
export function ratingsLineParts({ data, loading = false, failed = false }) {
  const lead = 'Service rating — ';
  if (loading) return { lead, score: '', rest: 'loading…' };
  if (failed || !data) return { lead: '', score: '', rest: 'Service rating unavailable.' };
  const count = Number(data.total_count) || 0;
  const score = tenPointScore(data.average);
  if (!count || score === null) return { lead, score: '', rest: 'No ratings for this period.' };
  return { lead, score: `${score}/10`, rest: ` average · ${count.toLocaleString('en-PH')} ${count === 1 ? 'response' : 'responses'}` };
}

/** The same line as plain text. */
export const ratingsLine = (args) => {
  const { lead, score, rest } = ratingsLineParts(args);
  return `${lead}${score}${rest}`;
};

/**
 * The link on the receipt: the rating page with the code after the # (it stays in the browser and is never sent to the server).
 * The plain page link and the printed code remain as the fallback.
 */
export const ratingPath = '/rate';
export const ratingLink = (origin, code) => `${String(origin ?? '').replace(/\/+$/, '')}${ratingPath}#${cleanCode(code)}`;
export const ratingPlainLink = (origin) => `${String(origin ?? '').replace(/\/+$/, '')}${ratingPath}`;

/** The code carried in a page address hash ("#ABCD-EFGH-JKMN"), or '' when there is none or it is not a valid code. */
export function codeFromHash(hash) {
  const raw = String(hash ?? '').replace(/^#/, '');
  if (!raw) return '';
  const clean = cleanCode(raw);
  return clean.length === CODE_LENGTH && CODE_CHARS.test(clean) ? clean : '';
}
