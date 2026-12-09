'use client';

import { useEffect, useState } from 'react';
import { getTransactionRatingCode } from '../../lib/api/ratings.js';
import { RATING_SLIP_QR_SIZE, printRatingSlip, removeRatingSlipPrintFrame } from '../../lib/ui/rating-slip-print.js';
import { ratingLink, ratingPlainLink, showCode } from '../../lib/ui/ratings.js';
import RatingQr from './RatingQr.js';

// CC057: on a completed transaction, the one-time rating code staff give to a citizen who has no email (it is also on the receipt email).
export default function RatingCodePanel({ transactionId }) {
  const [state, setState] = useState({ forId: null, loading: true, code: null, used: false, failed: false });
  const [qrState, setQrState] = useState({ forLink: '', dataUrl: '' });
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState('');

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

  return (
    <div className="mt-4 rounded border border-slate-200 p-3 text-sm" data-testid="rating-code-panel">
      <p className="font-semibold text-slate-900">Service rating code</p>
      {current.failed ? <p className="text-slate-600">The code could not be loaded right now.</p> : (
        <>
          <p className="font-code text-lg font-bold tracking-widest" data-testid="rating-code">{current.code}</p>
          <p className="text-xs text-slate-600">{current.used ? 'This code has been used.' : 'Give this to the citizen to rate the service on the Rate page. It works once.'}</p>
          {!current.used && origin ? (
            <>
              <div className="mt-3 print:hidden">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handlePrint}
                  disabled={printing}
                  data-testid="rating-print"
                >
                  Print rating slip
                </button>
                {printError ? <p className="mt-2 text-xs text-red-700" role="alert">{printError}</p> : null}
              </div>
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
        </>
      )}
    </div>
  );
}
