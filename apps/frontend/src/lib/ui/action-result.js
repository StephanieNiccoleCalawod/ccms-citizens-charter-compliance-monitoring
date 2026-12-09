// The outcome of an explicit action (submit, save, publish, import, generate, send) as ONE result dialog (notify.succeeded /
// notify.failed, drawn by ResultModal): never a toast as well, never two dialogs. These rules decide what a failure says and
// what its "Try again" does, so every screen behaves the same:
//
//   invalid    the request (or the form itself) named fields to fix. Nothing was saved. The fields are marked inline by the
//              screen; Try again and Close both return focus to the first field that needs correction (sending the same thing
//              again would be refused the same way). A conflict on a field ("An office with this name already exists.") says
//              the server's own reason; other field errors say to check the highlighted fields.
//   uncertain  the connection dropped or the server failed mid-way (isAmbiguousWrite): the action may already have been done.
//              A list lookup cannot prove whether a request completed. Try again returns to the form so the user can check
//              manually before another attempt. An action that is safe to repeat may be sent again.
//   failed     the server answered with a refusal (conflict, not allowed, not found ...): nothing was done, so sending again is
//              safe; Try again sends again.
import { isAmbiguousWrite } from './backdate.js';
import { notify } from './notify.js';
import { MESSAGES, saveFailureMessage } from './save-feedback.js';

const hasDetails = (err) => Boolean(err?.details && typeof err.details === 'object' && !Array.isArray(err.details) && Object.keys(err.details).length);

/** 'invalid' | 'uncertain' | 'failed' (see above). */
export function failureKind(err) {
  if ((err?.status === 400 || err?.status === 409 || err?.status === 422) && hasDetails(err)) return 'invalid';
  if (isAmbiguousWrite(err)) return 'uncertain';
  return 'failed';
}

/**
 * Moves focus to a field once the result dialog has closed (the dialog first gives focus back to what opened it, so this
 * waits a moment). `target` is an element id, an element, or a function that does the focusing.
 */
export function focusAfterDialog(target) {
  if (!target || typeof window === 'undefined') return;
  window.setTimeout(() => {
    if (typeof target === 'function') return target();
    const el = typeof target === 'string' ? document.getElementById(target) : target;
    el?.focus?.();
  }, 30);
}

/** The success dialog: the action's title and message (with the ticket or tracking number when there is one), and Done. */
export function showActionSuccess({ title, message, onDone, actionLabel, onAction } = {}) {
  return notify.succeeded({ title, message, onDone, actionLabel, onAction });
}

/** A form that the screen itself found incomplete: nothing was sent. Focus goes back to the first field to fix. */
export function showInvalidForm({ title, message = MESSAGES.validation, focus } = {}) {
  const back = () => focusAfterDialog(focus);
  return notify.failed({ title, message, onRetry: back, onClose: back });
}

/** The plain reason shown for a failure (the server's own words when safe, else a standard sentence). */
export function failureReason(err, specific = null) {
  if (failureKind(err) === 'invalid' && err?.status !== 409) return MESSAGES.validation;
  return saveFailureMessage(err, specific);
}

/**
 * The failure dialog for an action that was sent.
 *   title         "Couldn’t save account", "Unable to issue ticket", ...
 *   err           the ApiError
 *   message       the screen's own sentence for this error (used when the server's is not safe to show)
 *   focus         the first field to correct (id, element or function), for invalid input and on Close
 *   retry         sends the same action again
 *   repeatable    the action is safe to send twice (such as a read): an uncertain failure is simply retried
 */
export function showActionFailure({ title, err, message = null, focus = null, retry = null, repeatable = false } = {}) {
  const kind = failureKind(err);
  const back = () => focusAfterDialog(focus);
  const reason = failureReason(err, message);
  if (kind === 'invalid') return notify.failed({ title, message: reason, onRetry: back, onClose: back });
  if (kind === 'uncertain' && !repeatable) {
    return notify.failed({ title, message: `${reason} It may have gone through: check before trying again.`, onRetry: back, onClose: back });
  }
  return notify.failed({ title, message: reason, onRetry: retry ?? back, onClose: back });
}

/** Focuses the first field marked invalid in a form (aria-invalid), else its first field. For `focus` above. */
export const firstInvalidIn = (formId) => () => {
  const form = typeof document === 'undefined' ? null : document.getElementById(formId);
  (form?.querySelector('[aria-invalid="true"]') ?? form?.querySelector('input:not([type="hidden"]), select, textarea'))?.focus();
};

/** Asks the form to submit again (the same checks and the same busy guard as a click on its submit button). */
export const resubmitForm = (formId) => () => document.getElementById(formId)?.requestSubmit();
