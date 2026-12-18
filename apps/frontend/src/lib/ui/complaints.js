import { TEXT_LIMITS } from 'ccms-shared/text-limits';
import { formatDateLong } from './date-format.js';

// Rules for the public complaint form and status page (CC032 / CC033), as pure functions. The wording says "complaint" (C-07).
// The category list mirrors COMPLAINT_CATEGORIES in the Oversight service (a test compares the two); the service decides.
export const CATEGORIES = Object.freeze([
  { value: 'REFUSAL_TO_ACCEPT', label: 'Refusal to accept a complete application or request' },
  { value: 'ADDITIONAL_REQUIREMENTS', label: 'Requirements added that were not in the Citizen’s Charter' },
  { value: 'ADDITIONAL_COSTS', label: 'Costs charged that are not in the Citizen’s Charter' },
  { value: 'NO_WRITTEN_NOTICE', label: 'No written notice of disapproval' },
  { value: 'DELAYED_SERVICE', label: 'Service not given within the processing time' },
  { value: 'NOT_ATTENDED', label: 'Not attended to during official hours or lunch break' },
  { value: 'NO_OFFICIAL_RECEIPT', label: 'No official receipt issued' },
  { value: 'FIXING', label: 'Fixing or dealing with fixers' },
  { value: 'OTHER', label: 'Other' },
]);
// DEF-14: the same numbers the Oversight service checks (ccms-shared/text-limits), never a second copy here.
export const LIMITS = Object.freeze({ description: TEXT_LIMITS.complaintDescription, name: TEXT_LIMITS.complaintName, email: TEXT_LIMITS.complaintEmail, tracking: TEXT_LIMITS.complaintTrackingNo });
export const EMPTY_FORM = Object.freeze({ office_id: '', category: '', description: '', tracking_no: '', name: '', email: '' });
export const STATUS_LABELS = Object.freeze({ RECEIVED: 'Received', ACKNOWLEDGED: 'Acknowledged', RESOLVED: 'Resolved' });
export const statusLabel = (status) => STATUS_LABELS[status] ?? 'In progress';
const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

/** Early feedback by field; the service checks again and its field messages are shown the same way. */
export function formErrors(form) {
  const e = {};
  if (!form.office_id) e.office_id = 'Choose the office.';
  if (!form.category) e.category = 'Choose a category.';
  const description = String(form.description ?? '').trim();
  // "Please specify" is optional, except for the category Other, where it is the only thing that says what the complaint is about.
  if (!description && form.category === 'OTHER') e.description = 'Please specify what happened.';
  else if (description.length > LIMITS.description) e.description = `The description must be ${LIMITS.description} characters or fewer.`;
  if (String(form.tracking_no ?? '').trim().length > LIMITS.tracking) e.tracking_no = `The tracking number must be ${LIMITS.tracking} characters or fewer.`;
  if (String(form.name ?? '').trim().length > LIMITS.name) e.name = `The name must be ${LIMITS.name} characters or fewer.`;
  const email = String(form.email ?? '').trim();
  if (email && (email.length > LIMITS.email || !EMAIL_RE.test(email))) e.email = 'Enter a valid email address.';
  return e;
}

export const remaining = (form) => LIMITS.description - String(form.description ?? '').length;

// DEF-10 B: a reference is CMP-YYYYMMDD-XXXX-XXXX-XXXX-XXXX (16 characters, no 0/O, 1/I/L). Old 6-character references
// (CMP-YYYYMMDD-XXXXXX) still work for a status lookup. The rule mirrors normalizeReference() in the Oversight service.
export const REFERENCE_PLACEHOLDER = 'CMP-YYYYMMDD-XXXX-XXXX-XXXX-XXXX';
const REFERENCE_BODY = /^CMP(\d{8})([A-HJKMNP-Z2-9]{16}|[A-HJKMNP-Z2-9]{6})$/;

/** The reference as typed or pasted: upper case, spaces removed, and the hyphens put back when it is a reference. */
export function normalizeReference(text) {
  const raw = String(text ?? '');
  const m = REFERENCE_BODY.exec(raw.toUpperCase().replace(/[\s-]+/g, ''));
  if (!m) return raw.replace(/\s+/g, '').toUpperCase();
  return m[2].length === 16 ? `CMP-${m[1]}-${m[2].match(/.{4}/g).join('-')}` : `CMP-${m[1]}-${m[2]}`;
}
export const referenceError = (text) => (normalizeReference(text) ? '' : 'Enter your reference number.');

/**
 * DEF-10 C: the reference from an email link, /complaint/status#ref=<reference>. A fragment is never sent to the server, so the
 * reference stays out of request logs; the page removes it from the address bar after reading it.
 */
export function referenceFromHash(hash) {
  const text = String(hash ?? '').replace(/^#/, '');
  if (!text) return '';
  try {
    return new URLSearchParams(text).get('ref')?.trim() ?? '';
  } catch {
    return '';
  }
}

/** The in-app link to a complaint's status: the reference in the fragment, never in a query. */
export const statusLink = (reference) => `/complaint/status#ref=${encodeURIComponent(reference)}`;

// DEF-10 A and DEF-09: the words around name, email and the reference.
export const NO_EMAIL_CAUTION = 'If you leave your email blank, we cannot send you updates. Your reference number will be the only way to check your complaint, and it usually cannot be recovered.';
export const OTHERS_GUIDANCE = 'Do not include personal details of other people.';
export const NO_EMAIL_WARNING = 'No email was given, so we cannot send you updates. Your reference number is the only way to check this complaint online. Save it now. It usually cannot be recovered.';
export const EMAIL_FAILED = 'We could not send the email. Write this number down.';
export const RECOVERY_NO_EMAIL = 'If you did not provide an email address when filing your complaint, email recovery will not be available.';

// DEF-10 D: reference number recovery has its own page, reached from "Forgot your reference number?" on the status page.
export const RECOVER_PATH = '/complaint/recover';
export const STATUS_PATH = '/complaint/status';
// Shown after every accepted request, whatever the server found, so the page never reveals whether an email is on file.
export const RECOVERY_SENT = 'If your email address is associated with a complaint, your reference number will be sent to your inbox.';
export const EMAIL_INVALID = 'Enter a valid email address.';
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** '' when the email looks like an address, otherwise the message to show (the server still decides). */
export function recoveryEmailError(text) {
  const value = String(text ?? '').trim();
  return value && value.length <= 254 && EMAIL_SHAPE.test(value) ? '' : EMAIL_INVALID;
}
export const STATUS_WAIT = 'Please wait and try again.';

/**
 * DEF-09: what the reference box says, by the server's email_sent: true (sent), null (no email given), false (could not send).
 * { tone: 'calm' | 'warning', lead, text }.
 */
export function referenceNotice(emailSent, email = '') {
  if (emailSent === true) {
    const address = String(email ?? '').trim();
    return { tone: 'calm', lead: 'Keep this number.', text: `${address ? `We also sent this to ${address}.` : 'We also sent this to your email.'} You need it to check the status of your complaint.` };
  }
  if (emailSent === false) return { tone: 'warning', lead: 'Keep this number.', text: EMAIL_FAILED };
  return { tone: 'warning', lead: 'Save this number now.', text: NO_EMAIL_WARNING };
}

/** What to tell the person about a failed request. Field problems from the service are returned by field. */
export function describeFailure(error) {
  if (error?.status === 400 && error.details && typeof error.details === 'object') return { message: 'Please correct the highlighted fields.', fields: error.details };
  if (error?.status === 429) return { message: error.message, fields: {} };
  if (error?.status === 503) return { message: 'Complaints cannot be filed right now. Please try again later.', fields: {} };
  return { message: error?.message || 'Something went wrong. Please try again in a few minutes.', fields: {} };
}

/** The privacy notice link, only when the institution has provided one (NEXT_PUBLIC_PRIVACY_NOTICE_URL). */
export const privacyNoticeUrl = (env = process.env) => {
  const url = String(env.NEXT_PUBLIC_PRIVACY_NOTICE_URL ?? '').trim();
  return /^(https?:\/\/|\/)/.test(url) ? url : '';
};

// S8-56: step 1 of the complaint form. The form opens only after the tracking number is found.
export const TRACKING_NOT_FOUND = 'We could not find this tracking number. Please check it and try again.';
export const TRACKING_REQUIRED = 'Enter your transaction tracking number.';

/** The line shown for a found number: "Found: Registrar's Office — Request for TOR, November 18, 2026". */
export function foundLine(found) {
  const where = [found?.office_name, found?.service_name].filter(Boolean).join(' — ');
  const day = found?.date ? formatDateLong(found.date) : '';
  return `Found: ${[where, day].filter(Boolean).join(', ')}`;
}

/**
 * The complaint reference as the staff Complaints list shows it: two short lines, like an old 6-character reference
 * ("CMP-20261207-" over "2EYVZT"). A DEF-10 B reference (CMP-YYYYMMDD-XXXX-XXXX-XXXX-XXXX) keeps its first two groups
 * on the second line, ending in "…"; the full reference stays in the tooltip, for screen readers and in the complaint's
 * own view. Display only: the reference itself, its search and its copy are unchanged.
 */
export function compactReference(reference) {
  const full = String(reference ?? '');
  const m = /^(CMP-\d{8}-)(.+)$/.exec(full);
  if (!m) return { head: full, code: '', full, shortened: false };
  const groups = m[2].split('-');
  const shortened = groups.length > 2;
  return { head: m[1], code: shortened ? `${groups.slice(0, 2).join('-')}…` : m[2], full, shortened };
}
