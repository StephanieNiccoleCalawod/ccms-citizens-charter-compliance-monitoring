'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import OfficeQr from '../offices/OfficeQr.js';
import BrandMark from '../ui/BrandMark.js';
import EmptyState from '../ui/EmptyState.js';
import { findOfficeByCode, getNowServing } from '../../lib/api/now-serving.js';
import { createPoller } from '../../lib/ui/analytics.js';
import {
  EMPTY_SERVING_TEXT,
  EMPTY_WAITING_TEXT,
  INITIAL,
  REFRESH_MS,
  ROTATE_WAITING_MS,
  connectionStatus,
  failed,
  formatManilaClock,
  isStale,
  nextWaitingPage,
  paginateWaiting,
  succeeded,
  waitingPageSizeForHeight,
} from '../../lib/ui/now-serving.js';

function servingGridClass(count) {
  if (count <= 1) return 'grid-cols-1';
  if (count === 2) return 'grid-cols-1 sm:grid-cols-2';
  if (count === 3) return 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3';
  if (count === 4) return 'grid-cols-1 sm:grid-cols-2';
  return 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3';
}

function servingNumberClass(count) {
  if (count <= 1) return 'text-[clamp(2.5rem,5.2vw,4.75rem)]';
  if (count === 2) return 'text-[clamp(2rem,3.6vw,3.5rem)]';
  if (count <= 4) return 'text-[clamp(1.6rem,2.7vw,2.65rem)]';
  return 'text-[clamp(1.35rem,2.1vw,2rem)]';
}

function ClassificationChip({ classification, darkSurface = false }) {
  const isPriority = classification === 'PRIORITY';
  if (darkSurface) {
    return (
      <span
        className={`inline-flex min-h-[22px] items-center rounded-full border px-2.5 py-0.5 text-xs font-bold leading-tight ${
          isPriority
            ? 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]'
            : 'border-[#CBD5E1] bg-[#E2E8F0] text-[#334155]'
        }`}
      >
        {isPriority ? 'Priority' : 'Regular'}
      </span>
    );
  }
  return (
    <span
      className={`inline-flex min-h-[22px] shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] xl:text-xs font-bold leading-tight ${
        isPriority
          ? 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]'
          : 'border-[#CBD5E1] bg-[#F1F5F9] text-[#475569]'
      }`}
    >
      {isPriority ? 'Priority' : 'Regular'}
    </span>
  );
}

function ConnectionBadge({ status, lastUpdatedShort }) {
  if (status === 'unavailable') {
    return (
      <span
        data-testid="now-serving-connection"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEE2E2] px-3 py-1 text-xs font-semibold text-[#B91C1C]"
      >
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#B91C1C]" />
        <span>Connection unavailable</span>
      </span>
    );
  }
  if (status === 'stale') {
    return (
      <span
        data-testid="now-serving-connection"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-3 py-1 text-xs font-semibold text-[#92400E]"
      >
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#D97706]" />
        <span>{lastUpdatedShort ? `Connection warning · Updated ${lastUpdatedShort}` : 'Connection warning'}</span>
      </span>
    );
  }
  if (status === 'retrying') {
    return (
      <span
        data-testid="now-serving-connection"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-3 py-1 text-xs font-semibold text-[#92400E]"
      >
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#D97706]" />
        <span>{lastUpdatedShort ? `Reconnecting · Updated ${lastUpdatedShort}` : 'Reconnecting…'}</span>
      </span>
    );
  }
  if (status === 'live') {
    return (
      <span
        data-testid="now-serving-connection"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#BBF7D0] bg-[#DCFCE7] px-3 py-1 text-xs font-semibold text-[#166534]"
      >
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#16A34A]" />
        <span>Live</span>
      </span>
    );
  }
  return (
    <span
      data-testid="now-serving-connection"
      className="inline-flex items-center gap-1.5 rounded-full border border-[#CBD5E1] bg-[#F1F5F9] px-3 py-1 text-xs font-semibold text-[#475569]"
    >
      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#64748B]" />
      <span>Connecting</span>
    </span>
  );
}

/**
 * CC059 Public Queue TV Display: 80:20 responsive layout (4fr left monitoring area : 1fr right PUP maroon QR panel).
 * Public, read-only, automatic live polling every 5s with controlled waiting-list pagination and zero personal data.
 */
export default function NowServingScreen() {
  const { officeCode } = useParams();
  const [office, setOffice] = useState({ state: 'loading', value: null });
  const [data, setData] = useState(INITIAL);
  const dataRef = useRef(INITIAL);
  const [nowMs, setNowMs] = useState(null);
  const [viewportHeight, setViewportHeight] = useState(1080);
  const [waitingPage, setWaitingPage] = useState(0);

  // Resolve office metadata from public configuration, retrying automatically on transient errors.
  useEffect(() => {
    let live = true;
    let retryTimer = null;
    const decodedCode = decodeURIComponent(String(officeCode ?? ''));

    const loadOffice = () => {
      findOfficeByCode(decodedCode)
        .then((found) => {
          if (!live) return;
          if (found) {
            setOffice({ state: 'ok', value: found });
          } else {
            setOffice({ state: 'missing', value: null });
          }
        })
        .catch(() => {
          if (!live) return;
          setOffice({ state: 'error', value: null });
          retryTimer = setTimeout(loadOffice, REFRESH_MS);
        });
    };

    loadOffice();
    return () => {
      live = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [officeCode]);

  // Keep Philippine local time ticking cleanly after hydration.
  useEffect(() => {
    const syncTimer = setTimeout(() => setNowMs(Date.now()), 0);
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearTimeout(syncTimer);
      clearInterval(interval);
    };
  }, []);

  // Adapt waiting queue page size cleanly to the available viewport height.
  useEffect(() => {
    const updateSize = () => setViewportHeight(window.innerHeight);
    const initTimer = setTimeout(updateSize, 0);
    window.addEventListener('resize', updateSize);
    return () => {
      clearTimeout(initTimer);
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  // Poll live queue snapshot every 5s via public API.
  useEffect(() => {
    if (office.state !== 'ok') return undefined;
    const poller = createPoller({
      load: () => getNowServing(office.value.office_id),
      intervalMs: REFRESH_MS,
      isVisible: () => typeof document === 'undefined' || document.visibilityState === 'visible',
      onSuccess: (view) => {
        dataRef.current = succeeded(view, Date.now());
        setData(dataRef.current);
      },
      onError: () => {
        dataRef.current = failed(dataRef.current);
        setData(dataRef.current);
      },
    });
    poller.start();
    const onVisible = () => {
      if (document.visibilityState === 'visible') poller.resumeIfStale();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      poller.stop();
    };
  }, [office]);

  const waitingList = data.view?.waiting ?? [];
  const pageSize = waitingPageSizeForHeight(viewportHeight);
  const pagination = paginateWaiting(waitingList, waitingPage, pageSize);

  // Rotate only the waiting list when more than one page exists; leave Now Serving and QR stationary.
  useEffect(() => {
    if (pagination.totalPages <= 1) return undefined;
    const timer = setInterval(() => {
      setWaitingPage((prev) => nextWaitingPage(prev, pagination.totalPages));
    }, ROTATE_WAITING_MS);
    return () => clearInterval(timer);
  }, [pagination.totalPages]);

  if (office.state === 'missing') {
    return (
      <main
        className="flex min-h-dvh items-center justify-center border-t-8 border-pup-maroon bg-[#F4F5F8] p-6 font-sans text-[#202938]"
        data-testid="now-serving-screen"
      >
        <EmptyState
          surface="card"
          icon="building"
          title="This office was not found."
          description="Check the display URL or select an active office from the public directory."
          actionLabel="Go to public home"
          actionHref="/"
        />
      </main>
    );
  }

  if (office.state === 'error') {
    return (
      <main
        className="flex min-h-dvh items-center justify-center border-t-8 border-pup-maroon bg-[#F4F5F8] p-6 font-sans text-[#202938]"
        data-testid="now-serving-screen"
      >
        <div className="w-full max-w-lg rounded-2xl border border-[#FECACA] bg-white p-8 text-center shadow-sm" role="status">
          <div className="mx-auto mb-4 flex justify-center">
            <BrandMark size={48} />
          </div>
          <ConnectionBadge status="unavailable" />
          <h1 className="mt-4 font-serif text-2xl text-[#202938]">Unable to load queue display</h1>
          <p className="mt-2 text-sm text-[#55637A]">
            Queue synchronization is temporarily unavailable. Reconnecting automatically…
          </p>
        </div>
      </main>
    );
  }

  if (office.state === 'loading') {
    return (
      <main
        className="flex min-h-dvh items-center justify-center border-t-8 border-pup-maroon bg-[#F4F5F8] p-6 font-sans text-[#202938]"
        data-testid="now-serving-screen"
      >
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-10 py-8 text-center shadow-sm" role="status">
          <BrandMark size={48} />
          <p className="text-lg font-semibold text-[#202938]">Loading queue display…</p>
        </div>
      </main>
    );
  }

  const officeName = office.value.office_name;
  const currentCode = office.value.office_code;
  const serverOffsetMs = data.view?.serverOffsetMs ?? 0;
  const manilaNow = nowMs !== null ? formatManilaClock(nowMs + serverOffsetMs) : { time: '--:-- --', shortTime: '--:--', date: '' };
  const lastUpdated = data.updatedAt ? formatManilaClock(data.updatedAt + serverOffsetMs) : null;
  const conn = connectionStatus(data);
  const calledList = data.view?.called ?? [];
  const counts = data.view?.counts ?? { called: 0, waiting: 0, waiting_priority: 0, waiting_regular: 0, served: 0 };

  return (
    <main
      className="queue-tv-layout bg-[#F4F5F8] font-sans text-[#202938]"
      data-testid="now-serving-screen"
    >
      {/* LEFT COLUMN (~80% on landscape): Header + Upper Now Serving + Lower Waiting Queue */}
      <div className="queue-tv-left" data-testid="queue-tv-left">
        {/* Compact Institutional Office Identification Header */}
        <header
          data-testid="now-serving-header"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3 shadow-2xs xl:px-5 xl:py-3.5"
        >
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark size={40} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] xl:text-[11px] font-bold uppercase tracking-wider text-[#55637A]">
                  PUP Quezon City · Public Queue Display
                </span>
                <span className="inline-flex items-center rounded-md border border-[#F3C5C5] bg-[#FDF2F2] px-2 py-0.5 text-[10px] font-bold tracking-wide text-pup-maroon">
                  {currentCode}
                </span>
              </div>
              <h1 className="truncate font-serif text-xl uppercase leading-tight tracking-tight text-pup-maroon sm:text-2xl xl:text-[28px]">
                {officeName}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
            <div className="text-right" data-testid="now-serving-clock">
              <p className="text-base xl:text-lg font-extrabold tabular-nums leading-tight text-[#202938]">
                {manilaNow.time}
              </p>
              <p className="text-[11px] font-medium text-[#55637A]">
                {manilaNow.date ? `Philippine Time · ${manilaNow.date}` : 'Philippine Time (PHT)'}
              </p>
            </div>
            <ConnectionBadge status={conn} lastUpdatedShort={lastUpdated?.shortTime ?? ''} />
          </div>
        </header>

        {/* Discreet Stale / Sync Warning Bar */}
        {isStale(data) ? (
          <div
            role="status"
            data-testid="now-serving-stale"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FDE68A] bg-[#FEF3C7] px-4 py-2 text-xs xl:text-sm font-semibold text-[#92400E]"
          >
            <span>Connection warning: Live queue updates are temporarily unavailable.</span>
            <span className="tabular-nums">
              {lastUpdated?.time ? `Last updated ${lastUpdated.time} PHT · Reconnecting automatically…` : 'Reconnecting automatically…'}
            </span>
          </div>
        ) : null}

        {/* Primary Queue Monitoring Area (50/50 vertical split on landscape) */}
        <div className="queue-monitoring" data-testid="queue-monitoring">
          {data.status === 'error' && !data.view ? (
            <EmptyState
              variant="warning"
              surface="card"
              icon="sync"
              title="Queue synchronization unavailable"
              description="The queue cannot be reached right now. Retrying automatically every 5 seconds…"
              className="flex flex-col justify-center lg:col-span-full lg:row-span-2"
            />
          ) : data.status === 'loading' && !data.view ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center shadow-2xs lg:row-span-2" role="status">
              <p className="text-lg font-bold text-[#202938]">Loading live queue…</p>
              <p className="mt-1 text-sm text-[#55637A]">Retrieving currently called and waiting ticket numbers.</p>
            </div>
          ) : (
            <>
              {/* UPPER LEFT: NOW SERVING */}
              <section
                aria-live="polite"
                aria-labelledby="tv-now-serving-heading"
                data-testid="now-serving-current"
                className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[#2A364F] bg-[#161E2E] text-white shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#101726] px-4 py-2.5 xl:px-5 xl:py-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      id="tv-now-serving-heading"
                      className="inline-flex items-center gap-2 rounded-full bg-pup-maroon px-3.5 py-1 text-xs xl:text-sm font-extrabold uppercase tracking-widest text-white"
                    >
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 rounded-full ${calledList.length > 0 ? 'bg-[#FDE68A]' : 'bg-white/40'}`}
                      />
                      <span>NOW SERVING</span>
                    </span>
                    <span className="text-xs xl:text-sm font-semibold text-slate-300">
                      {calledList.length > 0
                        ? `${calledList.length} counter${calledList.length === 1 ? '' : 's'} active`
                        : 'Counter idle'}
                    </span>
                  </div>

                  {counts.served > 0 ? (
                    <span className="rounded-full border border-white/15 bg-white/5 px-3 py-0.5 text-xs font-semibold tabular-nums text-slate-200">
                      Served today: {counts.served}
                    </span>
                  ) : null}
                </div>

                <div className="flex min-h-0 flex-1 flex-col p-3.5 xl:p-5">
                  {calledList.length === 0 ? (
                    <div
                      data-testid="now-serving-empty"
                      className="my-auto flex flex-col items-center justify-center rounded-xl border border-dashed border-white/15 bg-white/[0.03] px-6 py-6 text-center"
                    >
                      <p className="text-xl sm:text-2xl xl:text-3xl font-bold tracking-tight text-white">
                        {EMPTY_SERVING_TEXT}
                      </p>
                      <p className="mt-1.5 text-xs xl:text-sm text-slate-300">
                        Please keep your queue number ready. Called tickets will appear here.
                      </p>
                    </div>
                  ) : (
                    <div
                      data-testid="now-serving-grid"
                      className={`grid min-h-0 flex-1 gap-3 ${servingGridClass(calledList.length)} ${
                        calledList.length > 6 ? 'overflow-y-auto pr-1' : ''
                      }`}
                    >
                      {calledList.map((ticket) => (
                        <article
                          key={`${ticket.ticket_no}-${ticket.window_label}`}
                          data-testid="tv-called-card"
                          className="flex flex-col justify-between rounded-xl border border-white/15 border-l-4 border-l-pup-maroon bg-[#1F293D] px-4 py-3 xl:px-5 xl:py-4 shadow-sm"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] xl:text-xs font-bold uppercase tracking-widest text-[#FDE68A]">
                              NOW SERVING
                            </span>
                            <ClassificationChip classification={ticket.lane} darkSurface />
                          </div>

                          <p
                            className={`my-1.5 font-extrabold tabular-nums leading-none tracking-tight text-white ${servingNumberClass(calledList.length)}`}
                          >
                            {ticket.ticket_no}
                          </p>

                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="inline-flex items-center rounded-lg bg-pup-maroon px-3 py-1 text-sm xl:text-base font-bold text-white shadow-2xs">
                              {ticket.window_label}
                            </span>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {/* LOWER LEFT: WAITING QUEUE */}
              <section
                aria-labelledby="tv-waiting-heading"
                data-testid="now-serving-next"
                className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white text-[#202938] shadow-2xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 xl:px-5 xl:py-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2
                      id="tv-waiting-heading"
                      className="text-sm xl:text-base font-extrabold uppercase tracking-wider text-[#202938]"
                    >
                      WAITING &ndash; {counts.waiting} IN QUEUE
                    </h2>
                    {counts.waiting_priority > 0 ? (
                      <span className="inline-flex min-h-[22px] items-center rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E]">
                        {counts.waiting_priority} Priority
                      </span>
                    ) : null}
                    <span className="text-xs font-medium text-[#55637A]">
                      Priority called first
                    </span>
                  </div>

                  {pagination.totalPages > 1 ? (
                    <div
                      data-testid="waiting-pagination-info"
                      className="flex items-center gap-2.5 text-xs font-semibold text-[#55637A]"
                    >
                      <span className="tabular-nums">
                        Showing {pagination.startPosition}&ndash;{pagination.endPosition} of {pagination.totalItems}
                      </span>
                      <span className="rounded-full border border-[#E2E8F0] bg-white px-2.5 py-0.5 tabular-nums text-[#202938]">
                        Page {pagination.page + 1} of {pagination.totalPages}
                      </span>
                      <span className="inline-flex items-center gap-1" aria-hidden="true">
                        {Array.from({ length: pagination.totalPages }, (_, idx) => (
                          <span
                            key={idx}
                            className={`h-1.5 w-1.5 rounded-full transition-colors ${
                              idx === pagination.page ? 'bg-pup-maroon' : 'bg-[#CBD5E1]'
                            }`}
                          />
                        ))}
                      </span>
                    </div>
                  ) : null}
                </div>

                <div className="flex min-h-0 flex-1 flex-col p-3.5 xl:p-4">
                  {waitingList.length === 0 ? (
                    <EmptyState
                      surface="plain"
                      size="compact"
                      icon="users"
                      title={EMPTY_WAITING_TEXT}
                      className="my-auto"
                    >
                      Scan the QR code to get a queue number.
                    </EmptyState>
                  ) : (
                    <ol
                      key={pagination.page}
                      start={pagination.startPosition}
                      className={`grid min-h-0 grid-cols-1 gap-2.5 transition-opacity duration-300 sm:grid-cols-2 ${
                        pagination.items.length > 4 ? 'flex-1 sm:auto-rows-fr' : 'content-start'
                      }`}
                    >
                      {pagination.items.map((item) => (
                        <li
                          key={item.ticket_no}
                          data-testid="tv-waiting-item"
                          className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 xl:px-4 xl:py-3"
                        >
                          <div className="flex items-center gap-2.5">
                            <span className="inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg border border-[#CBD5E1] bg-white px-2 text-xs xl:text-sm font-bold tabular-nums text-[#475569]">
                              {item.position}.
                            </span>
                            <span className="whitespace-nowrap text-base font-extrabold tabular-nums tracking-tight text-[#202938] sm:text-lg lg:text-xl xl:text-2xl">
                              {item.ticket_no}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {item.requeued ? (
                              <span className="inline-flex min-h-[22px] items-center rounded-full border border-[#BFDBFE] bg-[#DBEAFE] px-2 py-0.5 text-[10px] font-bold text-[#1D4ED8]">
                                Re-queued
                              </span>
                            ) : null}
                            <ClassificationChip classification={item.lane} />
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      {/* RIGHT COLUMN (~20% on landscape, full height): Office-Specific QR Ticket Issuance */}
      <aside
        aria-label="Get a queue ticket via QR code"
        data-testid="queue-qr-panel"
        className="queue-qr-panel flex flex-col justify-between gap-3 rounded-2xl border border-pup-maroon-dark bg-pup-maroon p-4 xl:p-5 text-white shadow-sm"
      >
        <div className="text-center">
          <h2 className="text-base xl:text-xl font-extrabold uppercase tracking-wide leading-tight text-white">
            NEED A QUEUE NUMBER?
          </h2>
          <p className="mt-1 text-xs xl:text-sm font-medium text-white/90">
            Scan the QR code using your phone camera.
          </p>
        </div>

        <div className="mx-auto flex w-full max-w-[230px] flex-col items-center rounded-2xl bg-white p-3 text-[#202938] shadow-md">
          <OfficeQr
            officeCode={currentCode}
            size={320}
            margin={2}
            showFallback
            className="h-auto w-[clamp(136px,17vh,196px)] max-w-full"
          />
          <p className="mt-1.5 text-[11px] font-bold uppercase tracking-wider text-pup-maroon">
            {currentCode}
          </p>
        </div>

        <div className="rounded-xl border border-white/15 bg-black/15 px-3.5 py-2.5 xl:px-4 xl:py-3">
          <h3 className="text-[11px] xl:text-xs font-extrabold uppercase tracking-wider text-[#FDE68A]">
            HOW TO GET YOUR TICKET
          </h3>
          <ol className="mt-1.5 space-y-1 text-xs xl:text-[13px] font-medium leading-snug text-white/95">
            <li>1. Scan the QR code.</li>
            <li>2. Select the service you need.</li>
            <li>3. Choose your ticket type.</li>
            <li>4. Get your queue number.</li>
          </ol>
          <p className="mt-2 border-t border-white/15 pt-2 text-[11px] xl:text-xs font-semibold text-white/90">
            No account or personal information required.
          </p>
        </div>
      </aside>
    </main>
  );
}
