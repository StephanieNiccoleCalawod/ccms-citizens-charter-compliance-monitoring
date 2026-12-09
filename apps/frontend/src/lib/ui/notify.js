// The one notification (toast) store of CCMS. A page calls notify.success(...) or notify.error(...) when a save has really finished
// (success only after the server confirmed it), and the single <Toaster /> in the app shell shows it. No provider is needed: this is a
// small module-level store read with useSyncExternalStore.

export const SUCCESS_MS = 5000;
export const ERROR_MS = 8000;
export const MAX_TOASTS = 3;

let toasts = [];
let nextId = 1;
const listeners = new Set();
const timers = new Map();

function emit() {
  for (const listener of listeners) listener();
}

export function dismiss(id) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const before = toasts.length;
  toasts = toasts.filter((t) => t.id !== id);
  if (toasts.length !== before) emit();
}

function push(kind, message) {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text) return null;
  // The same message twice in a row is one notification (a double trigger never shows two).
  const last = toasts.at(-1);
  if (last && last.kind === kind && last.message === text) return last.id;
  const id = nextId++;
  toasts = [...toasts, { id, kind, message: text }].slice(-MAX_TOASTS);
  emit();
  timers.set(id, setTimeout(() => dismiss(id), kind === 'error' ? ERROR_MS : SUCCESS_MS));
  return id;
}

// S8-51: one result dialog for an outcome the person must read and acknowledge (Success, Warning, Failed) or decide (Confirm).
// It is opened with notify.result(...) and drawn once by <ResultModal /> in the app shell. A new result replaces the open one.
export const RESULT_VARIANTS = ['success', 'warning', 'error', 'confirm'];
export const RESULT_TITLES = { success: 'Success', warning: 'Warning', error: 'Failed', confirm: 'Please confirm' };
let current = null;
let nextResultId = 1;

const fn = (value) => (typeof value === 'function' ? value : null);

function result({ variant = 'success', title, message, confirmLabel, cancelLabel, onConfirm, danger = false, onDone, onRetry, onClose, retryLabel, actionLabel, onAction } = {}) {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text) return null;
  const kind = RESULT_VARIANTS.includes(variant) ? variant : 'error';
  current = {
    id: nextResultId++,
    variant: kind,
    title: (typeof title === 'string' && title.trim()) || RESULT_TITLES[kind],
    message: text,
    confirmLabel: confirmLabel || (kind === 'confirm' ? 'Confirm' : kind === 'success' ? 'Done' : kind === 'error' ? 'Close' : 'OK'),
    cancelLabel: cancelLabel || 'Cancel',
    onConfirm: kind === 'confirm' && typeof onConfirm === 'function' ? onConfirm : null,
    danger: kind === 'confirm' && danger === true,
    // Action results (see notify.succeeded / notify.failed): what Done, Try again and Close do after the dialog has closed.
    onDone: fn(onDone),
    onRetry: kind === 'error' ? fn(onRetry) : null,
    onClose: fn(onClose),
    retryLabel: retryLabel || 'Try again',
    // DEF-03: a success may offer one follow-up ("Print acknowledgement slip"); Done stays the main button.
    actionLabel: kind === 'success' && fn(onAction) && typeof actionLabel === 'string' && actionLabel.trim() ? actionLabel.trim() : null,
    onAction: kind === 'success' ? fn(onAction) : null,
  };
  emit();
  return current.id;
}

/**
 * Closes the result dialog. `how` is 'done' (Done / OK, also Esc or the backdrop on a success), 'retry' (Try again) or 'close'
 * (Close, Esc or the backdrop on a failure). The matching callback runs after the dialog is gone, so it can move focus or
 * open the next thing without a second dialog on top.
 */
export function dismissResult(how = 'close') {
  if (!current) return;
  const closed = current;
  current = null;
  emit();
  const next = how === 'action' ? closed.onAction : how === 'retry' ? closed.onRetry : how === 'done' ? (closed.onDone ?? closed.onClose) : (closed.onClose ?? closed.onDone);
  if (next) next();
}

/**
 * The outcome of an explicit action (submit, save, publish, import, generate, send): one dialog, never a toast as well.
 *   succeeded: green check, the action's title and message, one Done button.
 *   failed:    red warning, the action's title, the plain reason, Try again and Close.
 */
function succeeded({ title, message, onDone, actionLabel, onAction } = {}) {
  return result({ variant: 'success', title, message, confirmLabel: 'Done', onDone, actionLabel, onAction });
}
function failed({ title, message, onRetry, onClose } = {}) {
  return result({ variant: 'error', title, message, confirmLabel: 'Close', onRetry, onClose });
}

export const getResult = () => current;
export const getServerResult = () => null;

export const notify = {
  success: (message) => push('success', message),
  error: (message) => push('error', message),
  result,
  succeeded,
  failed,
  dismiss,
};

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getToasts = () => toasts;
export const getServerToasts = () => [];

/** For tests only: forget every notification and timer. */
export function resetNotifications() {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  toasts = [];
  nextId = 1;
  current = null;
  nextResultId = 1;
  emit();
}
