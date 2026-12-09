'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { referenceNotice, statusLink } from '../../lib/ui/complaints.js';
import { formatDateTime } from '../../lib/ui/date-format.js';
import { printReferenceSheet } from '../../lib/ui/complaint-reference-print.js';

// DEF-09: the complaint reference in one highlighted box (amber border, warning icon, bold lead sentence) with Copy and Print / Save.
// The words depend on the server's email_sent: true (sent), null (no email given), false (could not send). role="status" announces
// the box once when it appears.
export default function ReferenceNotice({ reference, emailSent = null, email = '' }) {
  const notice = referenceNotice(emailSent, email);
  const [copy, setCopy] = useState('idle'); // idle | copied | failed
  const [printError, setPrintError] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copyReference() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(reference);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
    timer.current = setTimeout(() => setCopy('idle'), 4000);
  }

  function print() {
    setPrintError('');
    try {
      printReferenceSheet({ reference, filedOn: formatDateTime(new Date().toISOString()), statusUrl: typeof window !== 'undefined' ? `${window.location.origin}/complaint/status` : '' });
    } catch {
      setPrintError('Printing is not available here. Copy the number or write it down.');
    }
  }

  return (
    <div className="space-y-3">
      <div role="status" className="rounded-lg border-2 border-amber-500 bg-amber-50 p-4 text-amber-950" data-testid="complaint-reference-box" data-tone={notice.tone}>
        <div className="flex items-start gap-3">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-sm font-bold">{notice.lead} Your reference number is:</p>
            <p className="break-all font-mono text-xl font-bold tracking-wide text-ink sm:text-2xl" data-testid="complaint-reference">{reference}</p>
            <p className={`text-sm ${notice.tone === 'warning' ? 'font-semibold' : ''}`} data-testid="complaint-reference-message">{notice.text}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 sm:pl-8">
          <button type="button" className="btn-secondary" onClick={copyReference} data-testid="complaint-reference-copy">Copy</button>
          <button type="button" className="btn-secondary" onClick={print} data-testid="complaint-reference-print">Print / Save</button>
          <span className="text-sm font-semibold" aria-live="polite" data-testid="complaint-reference-copied">
            {copy === 'copied' ? 'Copied' : copy === 'failed' ? 'Could not copy. Select the number and copy it.' : ''}
          </span>
        </div>
        {printError ? <p className="mt-2 text-sm text-red-700 sm:pl-8">{printError}</p> : null}
      </div>
      <p className="text-sm"><Link href={statusLink(reference)} className="btn-link">Check the status of this complaint</Link></p>
    </div>
  );
}
