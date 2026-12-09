'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import PublicHeader from '../layout/PublicHeader.js';
import PageBack from '../ui/PageBack.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import StatusBadge from '../ui/StatusBadge.js';
import { getComplaintStatus, recoverReferences } from '../../lib/api/complaints.js';
import { formatDateTime } from '../../lib/ui/date-format.js';
import { RECOVERY_NO_EMAIL, REFERENCE_PLACEHOLDER, STATUS_WAIT, normalizeReference, referenceError, referenceFromHash, statusLabel } from '../../lib/ui/complaints.js';

const NOT_FOUND = 'We could not find a complaint with that reference number. Check the number and try again.';
const FAILED = 'Something went wrong. Please try again in a few minutes.';

// CC033 / DEF-10 C: the status of a complaint by its reference. The lookup is a POST, so the reference never goes in a URL. A link from
// an email carries it in the fragment (#ref=...), which the browser does not send; it is read once and removed from the address bar.
// A new-format reference shows the status, the filed and due dates and, once resolved, the Office Head's reply; an old 6-character
// reference shows the status only. An unknown reference shows the same "not found" for every case.
export default function ComplaintStatus() {
  const [ref, setRef] = useState('');
  const [problem, setProblem] = useState('');
  const [state, setState] = useState({ kind: 'idle' });
  const asked = useRef(false);

  async function check(value) {
    const reference = normalizeReference(value);
    const bad = referenceError(value);
    setProblem(bad);
    if (bad) return;
    setRef(reference); // show the normalised reference
    setState({ kind: 'loading' });
    try {
      const result = await getComplaintStatus(reference);
      setState({ kind: 'found', result });
    } catch (failure) {
      if (failure?.status === 404) setState({ kind: 'missing' });
      else if (failure?.status === 429) setState({ kind: 'error', message: STATUS_WAIT });
      else setState({ kind: 'error', message: failure?.message || FAILED });
    }
  }

  useEffect(() => {
    if (asked.current || typeof window === 'undefined') return;
    asked.current = true;
    const { hash, search, pathname } = window.location;
    // Older links put the reference in ?ref=; it is read the same way and removed too, and the lookup still goes by POST.
    const fromLink = referenceFromHash(hash) || (new URLSearchParams(search).get('ref') ?? '').trim();
    if (!fromLink) return;
    window.history.replaceState(window.history.state, '', pathname);
    queueMicrotask(() => check(fromLink)); // after this effect; fills the box with the normalised reference
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const found = state.kind === 'found' ? state.result : null;
  const detailed = Boolean(found) && Object.hasOwn(found, 'filed_at');

  return (
    <div className="min-h-screen bg-slate-50">
      <PublicHeader />
      <main className="mx-auto max-w-xl space-y-6 px-4 py-8">
        <div>
          <PageBack href="/complaint" data-testid="complaint-status-back-link">Back to complaint</PageBack>
        </div>
        <form className="card space-y-4 p-6" onSubmit={(event) => { event.preventDefault(); check(ref); }} noValidate data-testid="complaint-status-form">
          <h1 className="text-xl font-bold text-maroon-950">Check the status of a complaint</h1>
          <div>
            <label htmlFor="s-ref" className="label">Reference number</label>
            <input id="s-ref" className="input font-code" value={ref} onChange={(event) => setRef(event.target.value)} placeholder={REFERENCE_PLACEHOLDER} autoComplete="off" spellCheck={false} aria-invalid={Boolean(problem)} aria-describedby={problem ? 's-ref-error' : 's-ref-help'} />
            <p id="s-ref-help" className="mt-1 text-xs text-slate-500">Capital or small letters, with or without hyphens.</p>
            {problem ? <p id="s-ref-error" className="mt-1 text-xs text-red-700">{problem}</p> : null}
          </div>
          <button type="submit" className="btn-primary" disabled={state.kind === 'loading'} aria-busy={state.kind === 'loading' || undefined}>{state.kind === 'loading' ? 'Checking…' : 'Check status'}</button>
          {found ? (
            <div className="space-y-3 border-t border-line pt-4" role="status" data-testid="complaint-status-result">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span>Complaint <strong className="break-all font-code">{found.reference}</strong>:</span>
                <StatusBadge variant={found.status}>{statusLabel(found.status)}</StatusBadge>
              </p>
              {detailed ? (
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-600">Filed</dt>
                    <dd className="text-ink" data-testid="complaint-status-filed">{formatDateTime(found.filed_at) || '-'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-600">Due</dt>
                    <dd className="text-ink" data-testid="complaint-status-due">{found.due_at ? formatDateTime(found.due_at) : 'Not set yet'}</dd>
                  </div>
                </dl>
              ) : null}
              {detailed && found.reply ? (
                <section aria-labelledby="complaint-reply-heading" className="rounded-lg border border-line bg-white p-4" data-testid="complaint-status-reply">
                  <h2 id="complaint-reply-heading" className="text-sm font-bold text-ink">Reply from the office</h2>
                  <p className="mt-2 whitespace-pre-line break-words text-sm text-ink">{found.reply}</p>
                </section>
              ) : null}
            </div>
          ) : null}
          {state.kind === 'missing' ? <p className="text-sm text-red-700" role="status" data-testid="complaint-status-missing">{NOT_FOUND}</p> : null}
          {state.kind === 'error' ? <ErrorBanner message={state.message} /> : null}
          <p className="text-sm"><Link href="/complaint" className="btn-link">File a complaint</Link></p>
        </form>
        <RecoveryForm />
      </main>
    </div>
  );
}

// DEF-10 D: "Send my reference number again". The answer is always the server's same sentence, whether or not anything was found.
function RecoveryForm() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState({ kind: 'idle' }); // idle | sending | sent | invalid | error
  const busy = useRef(false);

  async function submit(event) {
    event.preventDefault();
    if (busy.current) return;
    if (!email.trim()) { setState({ kind: 'invalid', message: 'Enter a valid email.' }); return; }
    busy.current = true;
    setState({ kind: 'sending' });
    try {
      const answer = await recoverReferences(email);
      setState({ kind: 'sent', message: answer?.message ?? '' });
    } catch (failure) {
      if (failure?.status === 400) setState({ kind: 'invalid', message: failure.details?.email ?? 'Enter a valid email.' });
      else if (failure?.status === 429) setState({ kind: 'error', message: STATUS_WAIT });
      else setState({ kind: 'error', message: failure?.message || FAILED });
    } finally {
      busy.current = false;
    }
  }

  return (
    <form className="card space-y-4 p-6" onSubmit={submit} noValidate data-testid="complaint-recover-form" aria-labelledby="recover-heading">
      <div>
        <h2 id="recover-heading" className="text-lg font-bold text-maroon-950">Send my reference number again</h2>
        <p className="mt-1 text-sm text-slate-700">Enter the email you gave when you filed the complaint.</p>
        <p className="mt-1 text-sm text-slate-700" data-testid="complaint-recover-no-email">{RECOVERY_NO_EMAIL}</p>
      </div>
      <div>
        <label htmlFor="r-email" className="label">Email</label>
        <input id="r-email" type="email" className="input" maxLength={254} autoComplete="email" value={email} onChange={(event) => { setEmail(event.target.value); if (state.kind === 'invalid') setState({ kind: 'idle' }); }}
          aria-invalid={state.kind === 'invalid'} aria-describedby={state.kind === 'invalid' ? 'r-email-error' : undefined} />
        {state.kind === 'invalid' ? <p id="r-email-error" className="mt-1 text-xs text-red-700">{state.message}</p> : null}
      </div>
      <button type="submit" className="btn-secondary" disabled={state.kind === 'sending'} aria-busy={state.kind === 'sending' || undefined}>{state.kind === 'sending' ? 'Sending…' : 'Send reference numbers'}</button>
      {state.kind === 'sent' ? <p className="text-sm text-slate-800" role="status" data-testid="complaint-recover-sent">{state.message}</p> : null}
      {state.kind === 'error' ? <ErrorBanner message={state.message} /> : null}
    </form>
  );
}
