'use client';

import { useEffect, useState } from 'react';
import StatusBanner from '../feedback/StatusBanner.js';
import { getTransaction } from '../../lib/api/transactions.js';
import { getTransactionRatingCode } from '../../lib/api/ratings.js';
import { ratingLink, ratingPlainLink, showCode } from '../../lib/ui/ratings.js';
import RatingQr from '../ratings/RatingQr.js';
import { ackEmailNotice, acknowledgementSlip } from '../../lib/ui/acknowledgement.js';

function Row({ label, children, testId }) {
  return (
    <div className="grid grid-cols-[13rem_1fr] border-b border-[#e2d3d3] last:border-b-0">
      <dt className="bg-pup-maroon-light px-3.5 py-3 text-sm font-bold uppercase tracking-wide text-pup-maroon-dark">{label}</dt>
      <dd className="px-3.5 py-3 text-base text-slate-900" data-testid={testId}>{children}</dd>
    </div>
  );
}

/**
 * CC049: the printable Acknowledgement of a started transaction (browser print). Loaded through the normal transaction
 * read, so the usual access rules apply (Office Staff their own, Office Head their office, Super Admin any). Available
 * whether or not the client gave an email and whether or not the acknowledgement email was sent.
 */
export default function AcknowledgementSlip({ id }) {
  const [state, setState] = useState({ status: 'loading', tx: null, message: null });
  const [rating, setRating] = useState({ loaded: false, code: null, used: false });

  useEffect(() => {
    let cancelled = false;
    getTransaction(id)
      .then((tx) => !cancelled && setState({ status: 'ready', tx, message: null }))
      .catch((err) => !cancelled && setState({
        status: 'failed',
        tx: null,
        message: err?.status === 403 ? 'You do not have access to this transaction.' : err?.status === 404 ? 'This transaction was not found.' : 'The transaction could not be loaded. Please try again.',
      }));
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (state.status !== 'ready' || state.tx?.status !== 'COMPLETED') return undefined;
    let live = true;
    getTransactionRatingCode(id)
      .then((r) => live && setRating({ loaded: true, code: r?.code ?? null, used: r?.used === true }))
      .catch(() => live && setRating({ loaded: true, code: null, used: false }));
    return () => {
      live = false;
    };
  }, [id, state.status, state.tx?.status]);

  if (state.status === 'loading') return <p className="text-sm text-slate-500">Loading the acknowledgement slip…</p>;
  if (state.status === 'failed') return <StatusBanner variant="error" message={state.message} />;

  const slip = acknowledgementSlip(state.tx);
  const mailNotice = ackEmailNotice(state.tx);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <button type="button" className="btn-primary" onClick={() => window.print()}>Print</button>
      </div>
      {mailNotice ? <div className="print:hidden" data-testid="ack-email-notice"><StatusBanner variant={mailNotice.tone} message={mailNotice.text} /></div> : null}
      <article className="ack-print-area doc-print-area card mx-auto max-w-2xl p-8" aria-labelledby="ack-title" data-testid="acknowledgement-slip">
        <header className="bg-pup-maroon px-4 py-2.5">
          <h1 id="ack-title" className="text-base font-bold uppercase tracking-wider !text-white">Acknowledgement slip</h1>
        </header>
        <dl className="border border-t-0 border-[#e2d3d3]">
          <Row label="Tracking number" testId="ack-tracking"><span className="font-code text-lg font-bold">{slip.trackingNo}</span></Row>
          <Row label="Office" testId="ack-office">{slip.office}</Row>
          <Row label="Service" testId="ack-service">{slip.service}</Row>
          <Row label="Received by" testId="ack-officer">{slip.officerName}</Row>
          <Row label="Position" testId="ack-position">{slip.officerPosition}</Row>
          <Row label="Date and time received" testId="ack-time">{slip.receivedAt}</Row>
        </dl>
        <p className="mt-6 text-base font-semibold text-slate-900" data-testid="ack-quote">{slip.quoteLine}</p>
        <section className="mt-6 border-t border-slate-200 pt-4" aria-label="Service rating" data-testid="ack-rating-block">
          <p className="text-sm font-bold uppercase tracking-wide text-pup-maroon-dark">Rate this service</p>
          {state.tx?.status === 'COMPLETED' && rating.code ? (
            rating.used ? (
              <p className="mt-1 text-sm text-slate-600">This one-time rating code has already been used.</p>
            ) : (
              <div className="mt-2 flex flex-wrap items-center gap-4">
                {typeof window !== 'undefined' ? (
                  <RatingQr value={ratingLink(window.location.origin, rating.code)} size={88} />
                ) : null}
                <div className="min-w-0 text-sm text-slate-700">
                  <p>
                    One-time rating code:{' '}
                    <span className="font-code text-sm font-semibold tracking-widest text-slate-900" data-testid="ack-rating-code">
                      {showCode(rating.code)}
                    </span>
                  </p>
                  <p className="mt-1 break-all">
                    Enter this code at {typeof window !== 'undefined' ? ratingPlainLink(window.location.origin) : '/rate'} (works once; no name or comment asked).
                  </p>
                </div>
              </div>
            )
          ) : (
            <p className="mt-1 text-sm text-slate-600">
              Issued once your transaction is completed — ask counter staff for your one-time rating code or check your completion email to rate this service at /rate.
            </p>
          )}
        </section>
      </article>
    </div>
  );
}
