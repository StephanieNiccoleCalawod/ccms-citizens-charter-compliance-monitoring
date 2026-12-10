'use client';

import { useEffect, useRef, useState } from 'react';
import { getTransactionRatingCode } from '../../lib/api/ratings.js';
import { RATING_SLIP_QR_SIZE, printRatingSlip, removeRatingSlipPrintFrame } from '../../lib/ui/rating-slip-print.js';
import { ratingLink, ratingPlainLink, showCode } from '../../lib/ui/ratings.js';
import RatingQr from './RatingQr.js';
import StatusBadge from '../ui/StatusBadge.js';

// DEF-17: a maroon-tinted block so staff notice the code: large grouped code, Copy code, Print rating slip as the main
// button, "It works once." A used code is dimmed with a Used badge and no main button.
// CC057: on a completed transaction, the one-time rating code staff give to a citizen who has no email (it is also on the receipt email).
export default function RatingCodePanel({ transactionId }) {
  const [state, setState] = useState({ forId: null, loading: true, code: null, used: false, failed: false });
  const [qrState, setQrState] = useState({ forLink: '', dataUrl: '' });
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState('');
  const [copy, setCopy] = useState('idle'); // idle | copied | failed
  const copyTimer = useRef(null);
  useEffect(() => () => clearTimeout(copyTimer.current), []);

  useEffect(() => {
    let live = true;
    getTransactionRatingCode(transactionId)
      .then((r) => live && setState({ forId: transactionId, loading: false, code: r.code, used: r.used, failed: false }))
      .catch(() => live && setState({ forId: transactionId, loading: false, code: null, used: false, failed: true }));
    return () => { live = false; };
  }, [transactionId]);

  useEffect(() => () => {
    removeRatingSlipPrintFrame();
  }, []);

  const current = state.forId === transactionId ? state : { loading: true, code: null, used: false, failed: false };
  if (current.loading || (!current.code && !current.failed)) return null;

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const fullLink = origin && current.code ? ratingLink(origin, current.code) : '';
  const cachedQr = qrState.forLink === fullLink ? qrState.dataUrl : '';

  async function copyCode() {
    clearTimeout(copyTimer.current);
    try {
      await navigator.clipboard.writeText(showCode(current.code));
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
    copyTimer.current = setTimeout(() => setCopy('idle'), 4000);
  }

  async function handlePrint() {
    if (!origin || !current.code || printing) return;
    setPrinting(true);
    setPrintError('');
    try {
      await printRatingSlip({ origin, code: current.code, qrDataUrl: cachedQr });
    } catch {
      setPrintError('The rating slip could not be prepared for printing. Please try again.');
    } finally {
      setPrinting(false);
    }
  }

  if (current.failed) {
    return (
      <div className="mt-4 rounded border border-slate-200 p-3 text-sm" data-testid="rating-code-panel">
        <p className="font-semibold text-slate-900">Service rating code</p>
        <p className="text-slate-600">The code could not be loaded right now.</p>
      </div>
    );
  }

  return (
    <div
      className={`mt-4 rounded-lg border-2 p-4 text-sm ${current.used ? 'border-slate-200 bg-slate-50 text-slate-500' : 'border-maroon-700 bg-maroon-50 text-ink'}`}
      data-testid="rating-code-panel"
      data-used={current.used ? 'true' : 'false'}
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className={`font-semibold ${current.used ? 'text-slate-600' : 'text-maroon-900'}`}>Give this code to the client</p>
        {current.used ? <StatusBadge variant="inactive" data-testid="rating-code-used">Used</StatusBadge> : null}
      </div>
      <p
        className={`mt-2 break-all font-code text-[30px] font-bold leading-tight tracking-wider ${current.used ? 'text-slate-400' : 'text-slate-900'}`}
        data-testid="rating-code"
      >
        {showCode(current.code)}
      </p>
      <p className="mt-1 text-xs">
        {current.used ? 'This code has been used.' : <>The client enters it on the Rate page to rate the service. <strong>It works once.</strong></>}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2 print:hidden">
        {!current.used && origin ? (
          <button type="button" className="btn-primary" onClick={handlePrint} disabled={printing} data-testid="rating-print">
            Print rating slip
          </button>
        ) : null}
        {current.used ? null : <button type="button" className="btn-secondary" onClick={copyCode} data-testid="rating-copy">Copy code</button>}
        <span className="text-sm font-semibold" aria-live="polite" data-testid="rating-copied">
          {copy === 'copied' ? 'Copied' : copy === 'failed' ? 'Could not copy. Select the code and copy it.' : ''}
        </span>
      </div>
      {printError ? <p className="mt-2 text-xs text-red-700" role="alert">{printError}</p> : null}
      {!current.used && origin ? (
        <>
          <div hidden aria-hidden="true" data-testid="rating-slip">
            <RatingQr
              value={fullLink}
              size={RATING_SLIP_QR_SIZE}
              onReady={(url) => setQrState({ forLink: fullLink, dataUrl: url })}
            />
            <p data-testid="rating-slip-code">{showCode(current.code)}</p>
            <p data-testid="rating-slip-link">{ratingPlainLink(origin)}</p>
          </div>
        </>
      ) : null}
    </div>
  );
}
