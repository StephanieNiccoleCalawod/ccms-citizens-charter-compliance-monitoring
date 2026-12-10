'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import PublicHeader from '../layout/PublicHeader.js';
import PageBack from '../ui/PageBack.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import StatusBadge from '../ui/StatusBadge.js';
import { getComplaintStatus } from '../../lib/api/complaints.js';
import { formatDateTime } from '../../lib/ui/date-format.js';
import { RECOVER_PATH, REFERENCE_PLACEHOLDER, STATUS_WAIT, normalizeReference, referenceError, referenceFromHash, statusLabel } from '../../lib/ui/complaints.js';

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
          <h1 className="title-section text-pup-maroon">Check the status of a complaint</h1>
          <div>
            <label htmlFor="s-ref" className="label">Reference number</label>
            {/* The error (and red border) appear only after a check was tried; typing a valid reference clears it. */}
            <input id="s-ref" className="input font-code" value={ref} onChange={(event) => { setRef(event.target.value); if (problem && !referenceError(event.target.value)) setProblem(''); }} placeholder={REFERENCE_PLACEHOLDER} autoComplete="off" spellCheck={false} aria-invalid={Boolean(problem)} aria-describedby={problem ? 's-ref-error s-ref-help' : 's-ref-help'} />
            <p id="s-ref-help" className="mt-1.5 text-[13px] text-ink-muted">Capital or small letters, with or without hyphens.</p>
            {problem ? <p id="s-ref-error" role="alert" className="mt-1.5 text-[13px] font-medium text-red-700">{problem}</p> : null}
            <p className="mt-2 text-right">
              <Link href={RECOVER_PATH} className="rounded-sm text-[13px] font-medium text-pup-maroon underline-offset-2 hover:underline focus:outline-none focus-visible:underline focus-visible:ring-2 focus-visible:ring-pup-maroon focus-visible:ring-offset-2" data-testid="complaint-forgot-reference-link">
                Forgot your reference number?
              </Link>
            </p>
          </div>
          <button type="submit" className="btn-primary" disabled={state.kind === 'loading'} aria-busy={state.kind === 'loading' || undefined}>{state.kind === 'loading' ? 'Checking…' : 'Check status'}</button>
          {found ? (
            <div className="space-y-3 border-t border-line pt-4" role="status" data-testid="complaint-status-result">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0">Complaint <strong className="break-all font-code font-semibold">{found.reference}</strong>:</span>
                <StatusBadge variant={found.status}>{statusLabel(found.status)}</StatusBadge>
              </p>
              {detailed ? (
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-semibold text-slate-600">Filed</dt>
                    <dd className="text-ink" data-testid="complaint-status-filed">{formatDateTime(found.filed_at) || '-'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-slate-600">Due</dt>
                    <dd className="text-ink" data-testid="complaint-status-due">{found.due_at ? formatDateTime(found.due_at) : 'Not set yet'}</dd>
                  </div>
                </dl>
              ) : null}
              {detailed && found.reply ? (
                <section aria-labelledby="complaint-reply-heading" className="rounded-lg border border-line bg-white p-4" data-testid="complaint-status-reply">
                  <h2 id="complaint-reply-heading" className="text-sm font-semibold text-ink">Reply from the office</h2>
                  <p className="mt-2 whitespace-pre-line break-words text-sm text-ink">{found.reply}</p>
                </section>
              ) : null}
            </div>
          ) : null}
          {state.kind === 'missing' ? <p className="text-sm text-red-700" role="status" data-testid="complaint-status-missing">{NOT_FOUND}</p> : null}
          {state.kind === 'error' ? <ErrorBanner message={state.message} /> : null}
          <p className="text-sm"><Link href="/complaint" className="btn-link">File a complaint</Link></p>
        </form>
      </main>
    </div>
  );
}

