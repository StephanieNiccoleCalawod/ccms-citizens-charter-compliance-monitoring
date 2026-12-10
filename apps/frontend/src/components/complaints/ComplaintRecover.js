'use client';

import { useRef, useState } from 'react';
import PublicHeader from '../layout/PublicHeader.js';
import PageBack from '../ui/PageBack.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import Spinner from '../ui/Spinner.js';
import { recoverReferences } from '../../lib/api/complaints.js';
import { EMAIL_INVALID, RECOVERY_NO_EMAIL, RECOVERY_SENT, STATUS_PATH, STATUS_WAIT, recoveryEmailError } from '../../lib/ui/complaints.js';

const FAILED = 'Something went wrong. Please try again in a few minutes.';

function MailIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 9v4.5M10 6.5h.01" />
    </svg>
  );
}

// DEF-10 D: recover a complaint reference number by email, on its own page (linked from "Forgot your reference number?").
// Every accepted request shows the same sentence (RECOVERY_SENT), so the page never tells anyone whether an email is on
// file. The server's rate limit (429) is kept; a second click while a request is in flight does nothing.
export default function ComplaintRecover() {
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false); // the field was left or a send was tried: only then show a format error
  const [state, setState] = useState({ kind: 'idle' }); // idle | sending | sent | invalid (server) | error
  const busy = useRef(false);

  const formatError = touched ? recoveryEmailError(email) : '';
  const fieldError = formatError || (state.kind === 'invalid' ? state.message : '');
  const sending = state.kind === 'sending';

  async function submit(event) {
    event.preventDefault();
    if (busy.current) return;
    setTouched(true);
    if (recoveryEmailError(email)) return;
    busy.current = true;
    setState({ kind: 'sending' });
    try {
      await recoverReferences(email);
      setState({ kind: 'sent' });
    } catch (failure) {
      if (failure?.status === 400) setState({ kind: 'invalid', message: failure.details?.email ?? EMAIL_INVALID });
      else if (failure?.status === 429) setState({ kind: 'error', message: STATUS_WAIT });
      else setState({ kind: 'error', message: failure?.message || FAILED });
    } finally {
      busy.current = false;
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <PublicHeader />
      <main className="mx-auto max-w-xl space-y-6 px-4 py-8">
        <div>
          <PageBack href={STATUS_PATH} data-testid="complaint-recover-back-link">Back to check status</PageBack>
        </div>
        <form className="card space-y-5 p-6 sm:p-8" onSubmit={submit} noValidate data-testid="complaint-recover-form" aria-labelledby="recover-heading" aria-describedby="recover-description">
          <div>
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-maroon-50 text-pup-maroon" aria-hidden="true">
              <MailIcon />
            </span>
            <h1 id="recover-heading" className="title-section mt-4 text-pup-maroon">Recover your reference number</h1>
            <p id="recover-description" className="mt-2 text-sm leading-relaxed text-ink-muted">
              Enter the email address you provided when filing your complaint. We&apos;ll send your reference number to that email.
            </p>
          </div>

          {state.kind === 'sent' ? (
            <div role="status" className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" data-testid="complaint-recover-sent">
              <svg aria-hidden="true" viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="10" cy="10" r="7.5" />
                <path d="m7 10.2 2 2 4-4.4" />
              </svg>
              <p>{RECOVERY_SENT}</p>
            </div>
          ) : null}

          <div>
            <label htmlFor="r-email" className="label">Email address</label>
            <input
              id="r-email"
              type="email"
              inputMode="email"
              className="input"
              maxLength={254}
              autoComplete="email"
              placeholder="Enter your email address"
              value={email}
              disabled={sending}
              onChange={(event) => {
                setEmail(event.target.value);
                if (state.kind === 'invalid' || state.kind === 'sent') setState({ kind: 'idle' });
              }}
              onBlur={() => { if (email.trim()) setTouched(true); }}
              aria-invalid={Boolean(fieldError)}
              aria-describedby={fieldError ? 'r-email-error' : undefined}
            />
            {fieldError ? <p id="r-email-error" role="alert" className="mt-1.5 text-[13px] font-medium text-red-700">{fieldError}</p> : null}
          </div>

          <button type="submit" className="btn-primary w-full sm:w-auto" disabled={sending} aria-busy={sending || undefined}>
            {sending ? <><Spinner /> Sending…</> : 'Send reference number'}
          </button>

          {state.kind === 'error' ? <ErrorBanner message={state.message} /> : null}

          <p className="flex items-start gap-2 rounded-lg border border-line bg-surface-muted px-4 py-3 text-[13px] leading-relaxed text-ink-muted" data-testid="complaint-recover-no-email">
            <InfoIcon />
            <span>{RECOVERY_NO_EMAIL}</span>
          </p>
        </form>
      </main>
    </div>
  );
}
