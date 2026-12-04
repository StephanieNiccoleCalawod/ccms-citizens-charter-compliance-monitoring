// Email validation and form error helpers for the Accounts modal (Add / Edit Account).
// Kept pure and aligned with Identity's parseAccountInput / EMAIL_TAKEN rules so client and server agree.

export const ACCOUNT_EMAIL_MAX = 254;
export const ACCOUNT_EMAIL_LOCAL_MAX = 64;

export const EMAIL_REQUIRED_MESSAGE = 'Enter an email address.';
export const EMAIL_INVALID_MESSAGE = 'Enter a valid email address.';
export const EMAIL_TAKEN_MESSAGE = 'An account already uses this email address.';

export const ACCOUNT_FIELD_ORDER = Object.freeze([
  'employee_no',
  'full_name',
  'email',
  'position',
  'role',
  'office_id',
  'password',
]);

const LOCAL_PART_RE = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const DOMAIN_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const TLD_RE = /^[A-Za-z]{2,63}$/;

/** Trims leading and trailing whitespace without altering letter case. */
export const trimAccountEmail = (value) => (typeof value === 'string' ? value.trim() : '');

/** Existing account email normalization rule: trimmed and lowercased. */
export const normalizeAccountEmail = (value) => trimAccountEmail(value).toLowerCase();

/** True when an email address (after trimming outer spaces) has a valid local part, domain labels, and 2+ letter TLD within 254 chars. */
export function isValidAccountEmail(value) {
  if (typeof value !== 'string') return false;
  const email = value.trim();
  if (!email || email.length > ACCOUNT_EMAIL_MAX) return false;
  const at = email.indexOf('@');
  if (at <= 0 || at !== email.lastIndexOf('@') || at === email.length - 1) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > ACCOUNT_EMAIL_LOCAL_MAX || !LOCAL_PART_RE.test(local)) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  if (!labels.every((label) => DOMAIN_LABEL_RE.test(label))) return false;
  return TLD_RE.test(labels[labels.length - 1]);
}

/**
 * Validates the Email field after trimming leading and trailing spaces:
 *   - Empty: "Enter an email address."
 *   - Invalid format: "Enter a valid email address."
 *   - Valid: null
 */
export function accountEmailError(value) {
  if (value !== undefined && value !== null && typeof value !== 'string') return EMAIL_INVALID_MESSAGE;
  const trimmed = trimAccountEmail(value);
  if (!trimmed) return EMAIL_REQUIRED_MESSAGE;
  if (!isValidAccountEmail(trimmed)) return EMAIL_INVALID_MESSAGE;
  return null;
}

/** Updates fieldErrors on Email change: clears a stale duplicate error immediately and clears format/empty errors once valid. */
export function nextEmailErrorsOnChange(fieldErrors, nextEmail) {
  if (!fieldErrors?.email) return fieldErrors;
  if (fieldErrors.email === EMAIL_TAKEN_MESSAGE || accountEmailError(nextEmail) === null) {
    const rest = { ...fieldErrors };
    delete rest.email;
    return rest;
  }
  return fieldErrors;
}

/** Updates fieldErrors on Email blur after user interaction. */
export function nextEmailErrorsOnBlur(fieldErrors, email, interacted = true) {
  if (!interacted) return fieldErrors;
  // A valid-looking address can still be taken. Keep the server error until the user edits it.
  if (fieldErrors?.email === EMAIL_TAKEN_MESSAGE) return fieldErrors;
  const problem = accountEmailError(email);
  const next = { ...(fieldErrors ?? {}) };
  if (problem) next.email = problem;
  else delete next.email;
  return next;
}

/** Maps an Identity error response onto fieldErrors, guaranteeing duplicate-email conflicts land on `email`. */
export function accountServerFieldErrors(err) {
  const details = err?.details && typeof err.details === 'object' ? { ...err.details } : {};
  if (err?.code === 'EMAIL_TAKEN' || (err?.status === 409 && details.email)) {
    details.email = EMAIL_TAKEN_MESSAGE;
  }
  return details;
}

/** Returns the DOM id of the first invalid field in modal order, or null. */
export function firstInvalidAccountField(errors) {
  if (!errors || typeof errors !== 'object') return null;
  return ACCOUNT_FIELD_ORDER.find((field) => Boolean(errors[field])) ?? null;
}
