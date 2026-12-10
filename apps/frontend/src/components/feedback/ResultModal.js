'use client';

import { useRef, useSyncExternalStore } from 'react';
import { dismissResult, getResult, getServerResult, subscribe } from '../../lib/ui/notify.js';
import Modal from '../modals/Modal.js';
import Button from '../ui/Button.js';

const TONE = {
  success: { icon: 'text-emerald-600', label: 'Success' },
  warning: { icon: 'text-amber-600', ring: 'bg-amber-50 ring-amber-100', label: 'Warning' },
  error: { icon: 'text-red-600', label: 'Failed' },
  confirm: { icon: 'text-maroon-700', ring: 'bg-maroon-50 ring-maroon-100', label: 'Confirm' },
};
const DANGER = { icon: 'text-red-600', ring: 'bg-red-50 ring-red-100' };

function Icon({ variant, danger }) {
  // The action results follow the reference design: a green ring with a check, and a red warning triangle.
  if (variant === 'success') {
    return (
      <svg viewBox="0 0 48 48" className={`mx-auto h-16 w-16 ${TONE.success.icon}`} fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-icon="check">
        <circle cx="24" cy="24" r="20" />
        <path d="m15.5 24.5 6 6 11-12" />
      </svg>
    );
  }
  if (variant === 'error' && !danger) {
    return (
      <svg viewBox="0 0 48 48" className={`mx-auto h-16 w-16 ${TONE.error.icon}`} fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-icon="warning">
        <path d="M21.2 7.6a3.2 3.2 0 0 1 5.6 0l16 28A3.2 3.2 0 0 1 40 40.4H8a3.2 3.2 0 0 1-2.8-4.8z" />
        <path d="M24 18v9.5M24 33.4v.1" />
      </svg>
    );
  }
  const path = variant === 'confirm' ? 'M8 8a2 2 0 1 1 3 1.7c-.7.4-1 .9-1 1.6M10 13.6v.1' : 'M10 6v4.5M10 13.6v.1';
  const tone = danger ? DANGER : TONE[variant];
  return (
    <span className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full ring-8 ${tone?.ring ?? ''}`} aria-hidden="true">
      <svg viewBox="0 0 20 20" className={`h-9 w-9 ${tone?.icon ?? ''}`} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="10" r="8" />
        <path d={path} />
      </svg>
    </span>
  );
}

/**
 * The one result dialog (drawn once by the app shell; a new result replaces the open one, so there is never a second dialog).
 *   Success:  white dialog, green check, the action's title and message, one maroon Done button.
 *   Failed:   red warning triangle, the action's title and plain reason, Try again (when the action gave one) and Close.
 *   Warning:  one OK button.  Confirm: Cancel and the confirm button (red when the action deletes something).
 * Focus starts on the main button; Esc and the backdrop close it (Done on a success, Close on a failure). It is announced as
 * an alert dialog. What Done, Try again and Close then do (open the preview, move focus to a field, send again) is the
 * action's own callback, run after the dialog has gone.
 */
export default function ResultModal() {
  const result = useSyncExternalStore(subscribe, getResult, getServerResult);
  const okRef = useRef(null);
  if (!result) return null;
  const isConfirm = result.variant === 'confirm';
  const isSuccess = result.variant === 'success';
  const canRetry = result.variant === 'error' && Boolean(result.onRetry);
  // DEF-08: closing and running happen together in the store, so a double click confirms once.
  const confirm = () => dismissResult('confirm');
  return (
    <Modal key={result.id} open title={result.title} role="alertdialog" initialFocusRef={okRef} onClose={() => dismissResult(isSuccess ? 'done' : 'close')} widthClass="max-w-sm" hideHeader flushBody>
      <div className="px-7 pb-7 pt-8 text-center" data-testid="result-modal" data-variant={result.variant}>
        <Icon variant={result.variant} danger={result.danger} />
        <p className="mt-5 text-xl font-bold text-slate-900" aria-hidden="true" data-testid="result-title">{result.title}</p>
        <p className="mt-2 break-words text-sm leading-relaxed text-slate-700" data-testid="result-message">
          <span className="sr-only">{TONE[result.variant].label}: </span>
          {result.message}
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          {isConfirm ? (
            <>
              <Button ref={okRef} variant="secondary" onClick={() => dismissResult()} className="min-w-[7rem]">{result.cancelLabel}</Button>
              <Button variant={result.danger ? 'danger' : 'primary'} onClick={confirm} className="min-w-[7rem]" data-testid="result-confirm">{result.confirmLabel}</Button>
            </>
          ) : canRetry ? (
            <>
              <Button ref={okRef} variant="primary" onClick={() => dismissResult('retry')} className="min-w-[8.5rem]" data-testid="result-retry">{result.retryLabel}</Button>
              <Button variant="secondary" onClick={() => dismissResult('close')} className="min-w-[8.5rem]" data-testid="result-close">{result.confirmLabel === 'OK' ? 'Close' : result.confirmLabel}</Button>
            </>
          ) : (
            <>
              <Button ref={okRef} variant="primary" onClick={() => dismissResult(isSuccess ? 'done' : 'close')} className={isSuccess ? 'min-w-[11rem]' : 'min-w-[7rem]'} data-testid="result-ok">
                {result.confirmLabel}
              </Button>
              {isSuccess && result.actionLabel ? (
                <Button variant="secondary" onClick={() => dismissResult('action')} className="min-w-[11rem]" data-testid="result-action">{result.actionLabel}</Button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
