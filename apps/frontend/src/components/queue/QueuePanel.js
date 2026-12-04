'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ROLES } from 'ccms-shared/roles';
import LockedNotice from '../access/LockedNotice.js';
import { canRequestAccess } from '../../lib/ui/access.js';
import ConfirmDialog from '../dialogs/ConfirmDialog.js';
import StatusBanner from '../feedback/StatusBanner.js';
import Button from '../ui/Button.js';
import EmptyState from '../ui/EmptyState.js';
import LoadingState from '../ui/LoadingState.js';
import StatusBadge from '../ui/StatusBadge.js';
import QueueWorkflowStage from './QueueWorkflowStage.js';
import TicketRequestedServices from './TicketRequestedServices.js';
import { listPublicOffices } from '../../lib/api/complaints.js';
import { listCounters } from '../../lib/api/operations.js';
import {
  callNextTicket,
  cancelStaffQueueTicket,
  getQueueBoard,
  issueStaffTicket,
  skipQueueTicket,
} from '../../lib/api/queue.js';
import { formatDate, formatDateTime } from '../../lib/ui/date-format.js';
import { notify } from '../../lib/ui/notify.js';
import {
  PRIORITY_OPTIONS,
  STAFF_CANCEL_OPTIONS,
  buildStartTransactionHref,
  deriveOfficeCounterMeta,
  laneLabel,
  validateStaffQueueCancel,
} from '../../lib/ui/queue.js';
import { downloadQueueQrPng } from '../../lib/ui/queue-qr.js';

const REFRESH_MS = 15_000;
const PRIORITY_GROUPS_ONLY = PRIORITY_OPTIONS.filter((o) => Boolean(o.value));

function DownloadIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 3.5v9.5m0 0-3.5-3.5M10 13l3.5-3.5" />
      <path d="M4 14.5v1a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-1" />
    </svg>
  );
}

/**
 * CC039 Queue Management module:
 * - State A (Landing Page): Active Service Counter Office selector, ticket prefix / counter window / routing policy metadata,
 *   Quick jump office shortcuts, and Counter Console Ready 4-column office availability grid.
 * - State B (Active Office Queue Console): Waiting / Called / Served summary KPI cards and a responsive 2-column workflow grid
 *   (Left column: Stage 1 Issue Ticket + Stage 2 Waiting, in call order; Right column: Stage 3 Call Next + Stage 4 Called / Now Serving;
 *   Full-width bottom section: Stage 5 Recently Served & Skipped No-Show Log).
 */
const QUEUE_DENIED = 'You do not have access to this office queue.';

export default function QueuePanel({ user }) {
  const isSuperAdmin = user.role === ROLES.SUPER_ADMIN;
  const [officeId, setOfficeId] = useState(isSuperAdmin ? '' : user.officeId ?? '');
  const [offices, setOffices] = useState([]);
  const [officesLoading, setOfficesLoading] = useState(true);
  const [counters, setCounters] = useState([]);
  const [selectedWindow, setSelectedWindow] = useState('');

  // Live board state from GET /api/operations/queue?office_id=
  const [board, setBoard] = useState({ officeId: null, data: null, message: null });
  const [busy, setBusy] = useState(null); // 'call' | 'issue' | ticket_id
  const busyRef = useRef(null); // mirrors `busy`, set synchronously so a double click/Enter cannot send two requests before a render

  // Ticket issuance controls
  const [lineType, setLineType] = useState('REGULAR'); // 'REGULAR' | 'PRIORITY'
  const [priorityGroup, setPriorityGroup] = useState('SENIOR_CITIZEN');
  const [visitorNote, setVisitorNote] = useState('');
  const [ticketNotes, setTicketNotes] = useState({}); // { [ticket_no]: string }

  // Confirmation dialogs & collapsible log
  const [confirmSkipTarget, setConfirmSkipTarget] = useState(null);
  const [confirmReinstateTarget, setConfirmReinstateTarget] = useState(null);
  const [confirmCancelTarget, setConfirmCancelTarget] = useState(null);
  const [cancelReasonCode, setCancelReasonCode] = useState('');
  const [cancelExplanation, setCancelExplanation] = useState('');
  const [cancelTouched, setCancelTouched] = useState(false);
  const [cancelServerError, setCancelServerError] = useState(null);
  const [historyTab, setHistoryTab] = useState('ACTIVITY'); // 'ACTIVITY' | 'CANCELLED'
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyByOffice, setHistoryByOffice] = useState({}); // { [officeId]: Array }
  const [emptyNote, setEmptyNote] = useState(false);
  const [downloadingQr, setDownloadingQr] = useState(false);

  useEffect(() => {
    let active = true;
    listPublicOffices()
      .then((items) => {
        if (active) setOffices(Array.isArray(items) ? items : []);
      })
      .catch(() => {
        if (active) setOffices([]);
      })
      .finally(() => {
        if (active) setOfficesLoading(false);
      });

    listCounters(isSuperAdmin ? undefined : user.officeId)
      .then((res) => {
        if (active) setCounters(Array.isArray(res?.items) ? res.items : []);
      })
      .catch(() => {
        if (active) setCounters([]);
      });

    return () => {
      active = false;
    };
  }, [isSuperAdmin, user.officeId]);

  const activeOfficeIndex = useMemo(() => {
    if (!officeId) return 0;
    const idx = offices.findIndex((o) => o.office_id === officeId);
    return idx >= 0 ? idx : 0;
  }, [offices, officeId]);

  const resolvedOffice = useMemo(
    () => (officeId ? offices.find((o) => String(o.office_id) === String(officeId)) ?? null : null),
    [offices, officeId],
  );

  const activeOffice = useMemo(() => {
    if (!officeId) return offices[0] ?? null;
    return (
      resolvedOffice ?? {
        office_id: officeId,
        office_code: 'DESK',
        office_name: 'Assigned Office',
        is_active: true,
      }
    );
  }, [offices, officeId, resolvedOffice]);

  async function downloadOfficeQr() {
    if (!resolvedOffice?.office_code || downloadingQr) return;
    setDownloadingQr(true);
    try {
      await downloadQueueQrPng({
        officeCode: resolvedOffice.office_code,
        officeName: resolvedOffice.office_name,
        origin: window.location.origin,
      });
    } catch {
      notify.error('Could not download the Queue QR code right now. Please try again.');
    } finally {
      setDownloadingQr(false);
    }
  }

  const activeMeta = useMemo(
    () => deriveOfficeCounterMeta(activeOffice, activeOfficeIndex, counters),
    [activeOffice, activeOfficeIndex, counters],
  );

  const activeWindowLabel = useMemo(() => {
    if (
      selectedWindow
      && activeMeta.activeCounters.some((c) => c.label === selectedWindow)
    ) {
      return selectedWindow;
    }
    return activeMeta.counterWindow;
  }, [selectedWindow, activeMeta]);

  const load = useCallback(async () => {
    if (!officeId) return;
    try {
      const data = await getQueueBoard(officeId);
      setBoard({
        officeId,
        data,
        message: null,
      });
    } catch (err) {
      const message = err?.status === 403
        ? QUEUE_DENIED
        : 'The queue could not be loaded. It will try again shortly.';
      setBoard((b) => (
        b.officeId === officeId
          ? { ...b, message }
          : { officeId, data: null, message }
      ));
    }
  }, [officeId]);

  useEffect(() => {
    if (!officeId) return undefined;
    // A hidden tab does not poll; coming back refreshes at once when the board is older than one interval.
    const visible = () => document.visibilityState !== 'hidden';
    let lastLoad = Date.now();
    const run = () => { lastLoad = Date.now(); return load(); };
    const first = setTimeout(run, 0);
    const refresh = setInterval(() => { if (visible()) run(); }, REFRESH_MS);
    const onVisible = () => { if (visible() && Date.now() - lastLoad >= REFRESH_MS) run(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [officeId, load]);

  function selectOffice(nextOfficeId) {
    setOfficeId(nextOfficeId);
    setSelectedWindow('');
    setEmptyNote(false);
  }

  function appendHistory(targetOfficeId, entry) {
    setHistoryByOffice((prev) => {
      const currentList = prev[targetOfficeId] ?? [];
      return {
        ...prev,
        [targetOfficeId]: [entry, ...currentList].slice(0, 30),
      };
    });
  }

  async function run(kind, action, success) {
    if (busyRef.current) return;
    busyRef.current = kind;
    setBusy(kind);
    setEmptyNote(false);
    try {
      const text = success(await action());
      if (text && kind === 'issue') notify.result({ variant: 'success', title: 'Ticket issued', message: text });
      else if (text) notify.success(text);
    } catch (err) {
      const message = err?.code === 'SKIP_TOO_EARLY'
          ? 'Skip is available 3 minutes after the call.'
          : err?.message || 'That did not work. Please try again.';
      if (kind === 'issue') notify.result({ variant: 'error', title: 'Couldn’t issue ticket', message });
      else notify.error(message);
    } finally {
      busyRef.current = null;
      setBusy(null);
      load();
    }
  }

  function callNext() {
    if (!officeId) return;
    run(
      'call',
      () => callNextTicket(officeId),
      (r) => {
        if (r.queue_empty) {
          setEmptyNote(true);
          return null;
        }
        return `Now calling ${r.ticket.ticket_no}`;
      },
    );
  }

  function issue() {
    if (!officeId) return;
    const trimmedNote = visitorNote.trim();
    const effectivePriority = lineType === 'PRIORITY' ? (priorityGroup || 'SENIOR_CITIZEN') : '';

    run(
      'issue',
      () => issueStaffTicket({
        office_id: officeId,
        ...(effectivePriority ? { priority_group: effectivePriority } : {}),
      }),
      (t) => {
        if (trimmedNote && t?.ticket_no) {
          setTicketNotes((prev) => ({ ...prev, [t.ticket_no]: trimmedNote }));
        }
        setVisitorNote('');
        return `Ticket ${t.ticket_no} issued (${laneLabel(t.lane).toLowerCase()} line)`;
      },
    );
  }

  function skipConfirmed(ticket) {
    if (!ticket || !officeId) return;
    setConfirmSkipTarget(null);

    run(
      ticket.ticket_id,
      () => skipQueueTicket(ticket.ticket_id, ticket.version),
      (r) => {
        appendHistory(officeId, {
          id: `skip-${r.ticket.ticket_id}-${Date.now()}`,
          ticket_id: r.ticket.ticket_id,
          ticket_no: r.ticket.ticket_no,
          lane: r.ticket.lane,
          action: 'SKIPPED',
          timestamp: new Date().toISOString(),
          note: ticketNotes[r.ticket.ticket_no] || 'Moved to tail of lane after no-show',
        });
        return `${r.ticket.ticket_no} moved to the end of the ${laneLabel(r.ticket.lane).toLowerCase()} line`;
      },
    );
  }

  function reinstateConfirmed(entry) {
    if (!entry || !officeId) return;
    setConfirmReinstateTarget(null);

    setHistoryByOffice((prev) => ({
      ...prev,
      [officeId]: (prev[officeId] ?? []).map((h) => (
        h.id === entry.id ? { ...h, action: 'REINSTATED' } : h
      )),
    }));
    notify.success(`${entry.ticket_no} is active in the waiting queue.`);
    load();
  }

  function openStaffCancelModal(ticket) {
    setConfirmCancelTarget(ticket);
    setCancelReasonCode('');
    setCancelExplanation('');
    setCancelTouched(false);
    setCancelServerError(null);
  }

  function closeStaffCancelModal() {
    if (busy === confirmCancelTarget?.ticket_id) return;
    setConfirmCancelTarget(null);
    setCancelReasonCode('');
    setCancelExplanation('');
    setCancelTouched(false);
    setCancelServerError(null);
  }

  const cancelCheck = validateStaffQueueCancel({ reasonCode: cancelReasonCode, explanation: cancelExplanation });
  const cancelReasonError = cancelServerError ?? (cancelTouched ? cancelCheck.error : null);

  async function submitStaffCancel() {
    if (!confirmCancelTarget || !officeId || busyRef.current) return;
    setCancelTouched(true);
    setCancelServerError(null);
    if (!cancelCheck.valid) return;

    const target = confirmCancelTarget;
    busyRef.current = target.ticket_id;
    setBusy(target.ticket_id);
    try {
      const response = await cancelStaffQueueTicket(target.ticket_id, {
        reason_code: cancelCheck.reasonCode,
        ...(cancelCheck.reasonCode === 'OTHER' ? { explanation: cancelCheck.explanation } : {}),
        version: target.version,
      });
      setConfirmCancelTarget(null);
      setCancelReasonCode('');
      setCancelExplanation('');
      setCancelTouched(false);
      setCancelServerError(null);
      notify.success(`Ticket ${response?.ticket?.ticket_no ?? target.ticket_no} cancelled and removed from the waiting queue.`);
      load();
    } catch (err) {
      if (err?.status === 400 && (err?.details?.reason_code || err?.details?.explanation || err?.details?.reason)) {
        setCancelServerError(err.details.explanation || err.details.reason_code || err.details.reason);
      } else {
        setConfirmCancelTarget(null);
        notify.error(err?.message || 'That did not work. Please try again.');
        load();
      }
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  }

  const current = board.officeId === officeId;
  const data = current ? board.data : null;

  const officeHistory = useMemo(() => {
    if (!officeId) return [];
    const recorded = historyByOffice[officeId] ?? [];
    const servedFromBoard = (data?.served_recent ?? [])
      .filter((t) => !recorded.some((r) => r.ticket_no === t.ticket_no && r.action === 'SERVED'))
      .map((t) => ({
        id: `board-served-${t.ticket_id}`,
        ticket_id: t.ticket_id,
        ticket_no: t.ticket_no,
        lane: t.lane,
        action: 'SERVED',
        timestamp: t.served_at || t.issued_at,
        note: ticketNotes[t.ticket_no]
          || (Array.isArray(t.services) && t.services.length > 0 ? t.services.map((s) => s.service_name).join(' · ') : 'Served at counter'),
      }));
    const skippedInWaiting = (data?.waiting ?? [])
      .filter((t) => Number(t.skip_count) > 0 && !recorded.some((r) => r.ticket_no === t.ticket_no))
      .map((t) => ({
        id: `board-skip-${t.ticket_id}`,
        ticket_id: t.ticket_id,
        ticket_no: t.ticket_no,
        lane: t.lane,
        action: 'SKIPPED',
        timestamp: t.issued_at,
        note: ticketNotes[t.ticket_no] || `Skipped ${t.skip_count} time${t.skip_count === 1 ? '' : 's'} (re-queued)`,
      }));
    return [...recorded, ...skippedInWaiting, ...servedFromBoard];
  }, [officeId, historyByOffice, data?.waiting, data?.served_recent, ticketNotes]);

  const cancelledHistory = Array.isArray(data?.cancelled) ? data.cancelled : [];

  const regularWaiting = data
    ? Math.max(0, Number(data.counts.waiting ?? 0) - Number(data.counts.waiting_priority ?? 0))
    : 0;

  function renderHistoryRow(item, showReinstate) {
    return (
      <li
        key={item.id}
        className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <span className="font-sans text-sm font-bold tabular-nums text-[#202938]">
            {item.ticket_no}
          </span>
          {item.lane ? (
            <StatusBadge variant={item.lane === 'PRIORITY' ? 'priority' : 'regular'}>
              {laneLabel(item.lane)}
            </StatusBadge>
          ) : null}
          <StatusBadge
            variant={
              item.action === 'SERVED'
                ? 'served'
                : item.action === 'REINSTATED'
                  ? 'reinstated'
                  : 'skipped'
            }
          >
            {item.action === 'SERVED'
              ? 'Served'
              : item.action === 'REINSTATED'
                ? 'Reinstated'
                : 'Skipped (No-Show)'}
          </StatusBadge>
          {item.note ? (
            <span className="font-sans text-xs break-words text-[#55637A]">
              &middot; {item.note}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3">
          {item.timestamp ? (
            <span className="font-sans text-xs tabular-nums text-[#55637A]">
              {formatDateTime(item.timestamp)}
            </span>
          ) : null}
          {showReinstate && item.action === 'SKIPPED' ? (
            <Button
              variant="secondary"
              size="sm"
              data-testid={`queue-reinstate-${item.ticket_no}`}
              onClick={() => setConfirmReinstateTarget(item)}
            >
              Reinstate
            </Button>
          ) : null}
        </div>
      </li>
    );
  }

  return (
    <div className="space-y-4" data-testid="queue-management">
      {/* Top Active Office Status Bar */}
      {officeId && activeOffice ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="queue-active-office-pill"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#F3C5C5] bg-[#FDF2F2] px-3 py-1 font-sans text-xs font-semibold text-pup-maroon"
            >
              <span className="font-bold">{activeMeta.shortCode}</span>
              <span>&middot;</span>
              <span>{activeOffice.office_name}</span>
            </span>

            {isSuperAdmin ? (
              <button
                type="button"
                data-testid="queue-back-offices"
                onClick={() => selectOffice('')}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 font-sans text-xs font-semibold text-[#202938] transition-colors hover:border-pup-maroon hover:text-pup-maroon focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
              >
                <span aria-hidden="true">&larr;</span>
                <span>All Offices</span>
              </button>
            ) : null}

            <Link
              href={`/queue/${encodeURIComponent(activeOffice.office_code)}/now-serving`}
              target="_blank"
              rel="noreferrer"
              data-testid="queue-open-now-serving"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 font-sans text-xs font-semibold text-[#202938] transition-colors hover:border-pup-maroon hover:text-pup-maroon focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
            >
              <span aria-hidden="true">&#8599;</span>
              <span>Open TV display</span>
            </Link>
          </div>
          <Button
            variant="outline"
            leadingIcon={<DownloadIcon />}
            onClick={downloadOfficeQr}
            loading={downloadingQr}
            loadingLabel="Preparing QR…"
            disabled={!resolvedOffice?.office_code}
            className="w-full sm:w-auto"
            data-testid="queue-download-qr"
          >
            Download Queue QR Code
          </Button>
          <p className="w-full basis-full font-sans text-[11px] text-[#55637A]">
            Open this on the waiting-area TV. It updates by itself.
          </p>
        </div>
      ) : null}

      {/* Active Service Counter Office Selection Card */}
      <section
        aria-label="Active service counter office"
        data-testid="queue-office-selector-card"
        className="card p-5"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="w-full lg:max-w-md">
            <label
              htmlFor={isSuperAdmin ? 'queue-office' : undefined}
              className="block font-sans text-[11px] font-bold uppercase tracking-wider text-[#55637A]"
            >
              Active Service Counter Office
            </label>

            {isSuperAdmin ? (
              <div className="mt-1.5">
                <select
                  id="queue-office"
                  data-testid="queue-office-select"
                  className="input select-chevron font-sans text-sm font-medium text-[#202938]"
                  value={officeId}
                  onChange={(e) => selectOffice(e.target.value)}
                >
                  <option value="">Choose an office...</option>
                  {offices.map((o) => (
                    <option key={o.office_id} value={o.office_id}>
                      {o.office_name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="mt-1.5 flex items-center gap-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2">
                <span className="inline-flex items-center rounded border border-[#F3C5C5] bg-[#FDF2F2] px-2 py-0.5 font-sans text-xs font-bold text-pup-maroon">
                  {activeMeta.shortCode}
                </span>
                <span className="font-sans text-sm font-semibold text-[#202938]">
                  {activeOffice?.office_name || 'Assigned Office'}
                </span>
              </div>
            )}
          </div>

          {/* Ticket Prefix, Counter Window, Routing Policy Metadata Box */}
          <div
            data-testid="queue-office-meta"
            className="grid grid-cols-3 divide-x divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-2.5 text-left"
          >
            <div className="px-3">
              <span className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                Ticket Prefix
              </span>
              <span className="mt-0.5 block font-sans text-xs font-bold tabular-nums text-[#202938] sm:text-sm">
                {activeMeta.ticketPrefix}
              </span>
            </div>

            <div className="px-3">
              <span className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                Counter Window
              </span>
              {activeMeta.activeCounters.length > 1 ? (
                <select
                  aria-label="Select counter window"
                  value={activeWindowLabel}
                  onChange={(e) => setSelectedWindow(e.target.value)}
                  className="mt-0.5 block w-full cursor-pointer bg-transparent font-sans text-xs font-bold text-[#202938] focus:outline-none sm:text-sm"
                >
                  {activeMeta.activeCounters.map((c) => (
                    <option key={c.counter_id} value={c.label}>
                      {c.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="mt-0.5 block truncate font-sans text-xs font-bold text-[#202938] sm:text-sm">
                  {activeWindowLabel}
                </span>
              )}
            </div>

            <div className="px-3">
              <span className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                Call order
              </span>
              <span className="mt-0.5 inline-flex items-center gap-1 font-sans text-xs font-bold text-[#B45309] sm:text-sm">
                <span aria-hidden="true">&#8645;</span>
                <span>{activeMeta.routingPolicy}</span>
              </span>
            </div>
          </div>
        </div>

        {/* Quick Office Selection Shortcuts (Super Admin) */}
        {isSuperAdmin && offices.length > 0 ? (
          <div
            data-testid="queue-quick-jump"
            className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[#E2E8F0] pt-3.5"
          >
            <span className="mr-1 font-sans text-xs font-medium text-[#55637A]">
              Quick jump:
            </span>
            {offices.map((o, idx) => {
              const meta = deriveOfficeCounterMeta(o, idx, counters);
              const selected = o.office_id === officeId;
              return (
                <button
                  key={o.office_id}
                  type="button"
                  data-testid={`queue-quick-jump-${meta.shortCode}`}
                  onClick={() => selectOffice(o.office_id)}
                  className={`cursor-pointer rounded-lg border px-2.5 py-1 font-sans text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon ${
                    selected
                      ? 'border-pup-maroon bg-[#FDF2F2] font-semibold text-pup-maroon'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] font-medium text-[#202938] hover:border-pup-maroon hover:bg-[#FDF2F2]/50 hover:text-pup-maroon'
                  }`}
                >
                  {o.office_name}
                </button>
              );
            })}
          </div>
        ) : null}
      </section>

      {/* STATE A: Queue Management Landing Page (No Office Selected Yet) */}
      {!officeId ? (
        <section
          aria-labelledby="queue-landing-heading"
          data-testid="queue-landing-card"
          className="card p-6"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F3C5C5] bg-[#FDF2F2] px-3 py-1 font-sans text-xs font-semibold text-pup-maroon">
            <span>Counter Console Ready</span>
          </span>

          <h2
            id="queue-landing-heading"
            className="mt-3 font-sans text-xl font-bold text-[#202938]"
          >
            Choose an office to open its live counter queue
          </h2>
          <p className="mt-1 max-w-2xl font-sans text-sm text-[#55637A]">
            Select any PUP Quezon City service desk below to view waiting visitors, call the next ticket number, or issue a walk-in queue slip.
          </p>

          <div
            data-testid="queue-office-grid"
            className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            {officesLoading ? (
              [0, 1, 2, 3].map((i) => <div key={i} className="h-32 animate-pulse rounded-xl bg-slate-100" />)
            ) : offices.map((o, idx) => {
              const meta = deriveOfficeCounterMeta(o, idx, counters);
              return (
                <button
                  key={o.office_id}
                  type="button"
                  data-testid={`queue-office-card-${meta.shortCode}`}
                  onClick={() => selectOffice(o.office_id)}
                  className="group flex h-full cursor-pointer flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-4 text-left transition-colors hover:border-pup-maroon hover:bg-[#FDF2F2]/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center rounded-md border border-[#F3C5C5] bg-[#FDF2F2] px-2 py-0.5 font-sans text-[11px] font-bold tracking-wide text-pup-maroon">
                        {meta.shortCode}
                      </span>
                      <StatusBadge variant={meta.ready ? 'ready' : 'inactive'}>
                        {meta.ready ? 'Ready' : 'Unavailable'}
                      </StatusBadge>
                    </div>

                    <h3 className="mt-3 font-sans text-sm font-bold leading-snug text-[#202938] group-hover:text-pup-maroon">
                      {o.office_name}
                    </h3>
                    <p className="mt-1 font-sans text-xs text-[#55637A]">
                      {meta.counterWindow}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[#E2E8F0] pt-3 font-sans text-xs font-semibold text-[#202938] group-hover:text-pup-maroon">
                    <span>Open counter console</span>
                    <span aria-hidden="true">&rarr;</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Error & Loading States */}
      {officeId && current && board.message ? (
        board.message === QUEUE_DENIED && canRequestAccess(user.role)
          ? <LockedNotice permissionKey="VIEW_OFFICE_QUEUE" role={user.role} message="You don’t have access to this office queue yet." />
          : <StatusBanner variant="error" message={board.message} />
      ) : null}
      {officeId && !current ? (
        <LoadingState>Loading the queue…</LoadingState>
      ) : null}

      {/* STATE B: Active Office Queue Console */}
      {officeId && data ? (
        <>
          {/* 1. Queue Summary KPI Cards (Waiting, Called, Served) */}
          <section
            aria-label="Queue summary"
            className="grid gap-4 sm:grid-cols-3"
            data-testid="queue-counts"
          >
            {/* Waiting Card */}
            <div className="card flex items-start justify-between p-5">
              <div>
                <span className="block font-sans text-[11px] font-bold uppercase tracking-wider text-[#55637A]">
                  Waiting
                </span>
                <p
                  data-testid="queue-count-waiting"
                  className="mt-1 font-sans text-3xl font-bold tabular-nums text-[#202938]"
                >
                  {data.counts.waiting}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 font-sans text-xs">
                  <span className="inline-flex items-center rounded-md border border-[#E2E8F0] bg-[#F4F5F8] px-2 py-0.5 font-semibold tabular-nums text-[#202938]">
                    {data.counts.waiting_priority} priority
                  </span>
                  <span className="text-[#55637A]">&middot; {regularWaiting} regular</span>
                </div>
              </div>
              <div
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#F0DDB0] bg-[#FFFBEB] text-[#D97706]"
              >
                <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="7.5" cy="6.5" r="2.5" />
                  <path d="M3 15.5c0-2.2 2-4 4.5-4s4.5 1.8 4.5 4" />
                  <circle cx="14" cy="7.5" r="2" />
                  <path d="M13.5 11.8c2 .2 3.5 1.7 3.5 3.7" />
                </svg>
              </div>
            </div>

            {/* Called Card */}
            <div className="card flex items-start justify-between p-5">
              <div>
                <span className="block font-sans text-[11px] font-bold uppercase tracking-wider text-[#55637A]">
                  Called
                </span>
                <p
                  data-testid="queue-count-called"
                  className="mt-1 font-sans text-3xl font-bold tabular-nums text-pup-maroon"
                >
                  {data.counts.called}
                </p>
                <p className="mt-2 font-sans text-xs text-[#55637A]">
                  {data.called.length > 0
                    ? `Now serving ${data.called[0].ticket_no} (${activeWindowLabel})`
                    : 'Counter currently idle'}
                </p>
              </div>
              <div
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#F3C5C5] bg-[#FDF2F2] text-pup-maroon"
              >
                <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 11V9a1 1 0 0 1 1-1h2.5L12 4.5v11L6.5 12H4a1 1 0 0 1-1-1Z" />
                  <path d="M14.5 7.5a3.5 3.5 0 0 1 0 5" />
                </svg>
              </div>
            </div>

            {/* Served Card */}
            <div className="card flex items-start justify-between p-5">
              <div>
                <span className="block font-sans text-[11px] font-bold uppercase tracking-wider text-[#55637A]">
                  Served
                </span>
                <p
                  data-testid="queue-count-served"
                  className="mt-1 font-sans text-3xl font-bold tabular-nums text-emerald-700"
                >
                  {data.counts.served}
                </p>
                <p className="mt-2 font-sans text-xs text-[#55637A]">
                  Completed today ({formatDate(data.queue_date) || '-'})
                </p>
              </div>
              <div
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700"
              >
                <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="10" cy="10" r="7" />
                  <path d="m7 10 2 2 4-4" />
                </svg>
              </div>
            </div>
          </section>

          {/* Today status line (applies to the whole workflow below, not one stage) */}
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-sans text-sm font-bold text-[#202938]">
              Today, {formatDate(data.queue_date) || '-'}
            </h2>
            <StatusBadge variant={data.queue_empty ? 'neutral' : 'waiting'}>
              {data.queue_empty ? 'Queue empty' : `${data.counts.waiting} waiting`}
            </StatusBadge>
            {Number(data.counts?.cancelled ?? 0) > 0 ? (
              <StatusBadge variant="cancelled" data-testid="queue-count-cancelled">
                {data.counts.cancelled} cancelled
              </StatusBadge>
            ) : null}
            {data.queue_empty || emptyNote ? (
              <span
                className="font-sans text-xs text-[#55637A]"
                data-testid="queue-empty"
                aria-live="polite"
              >
                No one is waiting in the queue. Issue a walk-in ticket to begin.
              </span>
            ) : null}
          </div>

          {/* 1-5. Responsive 2-column workflow grid (Left: Stages 1 & 2, Right: Stages 3 & 4, Bottom full-width: Stage 5).
              Uses container queries so the breakpoint responds to actual content width next to the sidebar. */}
          <div className="@container w-full min-w-0">
            <div
              data-testid="queue-workflow-grid"
              className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
            >
              {/* Left Column: Stage 1 (Issue Ticket) + Stage 2 (Waiting, in call order) */}
              <div data-testid="queue-workflow-left" className="flex min-w-0 flex-col gap-4">
                {/* Stage 1: Issue Ticket */}
                <QueueWorkflowStage
                  stage={1}
                  eyebrow="Stage 1 of 5"
                  title="Issue Ticket"
                  headingId="queue-issue-heading"
                  data-testid="queue-stage-1"
                >
                  <div className="flex flex-col gap-3.5">
                    {/* Line Type Segmented Toggle */}
                    <div>
                      <span className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                        Line Type
                      </span>
                      <div className="mt-1.5 grid w-full grid-cols-2 gap-1 rounded-lg border border-[#E2E8F0] bg-[#F4F5F8] p-1">
                        <button
                          type="button"
                          data-testid="queue-line-regular"
                          onClick={() => setLineType('REGULAR')}
                          className={`inline-flex cursor-pointer items-center justify-center rounded-md px-3 py-1.5 text-center font-sans text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon ${
                            lineType === 'REGULAR'
                              ? 'bg-white font-semibold text-[#202938] shadow-2xs'
                              : 'font-medium text-[#55637A] hover:text-[#202938]'
                          }`}
                        >
                          Regular Line
                        </button>
                        <button
                          type="button"
                          data-testid="queue-line-priority"
                          onClick={() => setLineType('PRIORITY')}
                          className={`inline-flex cursor-pointer items-center justify-center gap-1 rounded-md px-3 py-1.5 text-center font-sans text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon ${
                            lineType === 'PRIORITY'
                              ? 'border border-[#F0DDB0] bg-[#FFFBEB] font-semibold text-[#92400E] shadow-2xs'
                              : 'font-medium text-[#55637A] hover:text-[#202938]'
                          }`}
                        >
                          <span>Priority (senior, PWD, pregnant)</span>
                        </button>
                      </div>
                    </div>

                    {/* Statutory Priority Category Selector when Priority is chosen */}
                    {lineType === 'PRIORITY' ? (
                      <div>
                        <label
                          htmlFor="queue-priority"
                          className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#55637A]"
                        >
                          Priority Category
                        </label>
                        <select
                          id="queue-priority"
                          data-testid="queue-priority-select"
                          value={priorityGroup}
                          onChange={(e) => setPriorityGroup(e.target.value)}
                          className="input select-chevron mt-1.5 font-sans text-sm"
                        >
                          {PRIORITY_GROUPS_ONLY.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}

                    {/* Service / Visitor Note (Optional) */}
                    <div>
                      <label
                        htmlFor="queue-visitor-note"
                        className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#55637A]"
                      >
                        Service / Visitor Note (Optional)
                      </label>
                      <input
                        id="queue-visitor-note"
                        data-testid="queue-visitor-note"
                        type="text"
                        maxLength={80}
                        value={visitorNote}
                        onChange={(e) => setVisitorNote(e.target.value)}
                        placeholder="e.g., Grade Correction / TOR..."
                        className="input mt-1.5 font-sans text-sm"
                      />
                    </div>

                    <Button
                      data-testid="queue-issue-btn"
                      variant="success"
                      onClick={issue}
                      disabled={busy === 'issue'}
                      loading={busy === 'issue'}
                      loadingLabel="Issuing…"
                      className="mt-0.5 w-full"
                    >
                      Issue Ticket
                    </Button>
                  </div>
                </QueueWorkflowStage>

                {/* Stage 2: Waiting */}
                <QueueWorkflowStage
                  stage={2}
                  eyebrow="Stage 2 of 5"
                  title="Waiting, in call order"
                  headingId="queue-waiting-heading"
                  data-testid="queue-stage-2"
                >
                  <section
                    aria-labelledby="queue-waiting-heading"
                    data-testid="queue-waiting-panel"
                    className="flex flex-col"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                      <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F4F5F8] px-2 py-0.5 font-sans text-xs font-bold tabular-nums text-[#202938]">
                        {data.waiting.length}
                      </span>
                      <span className="inline-flex items-center gap-1 font-sans text-xs font-medium text-[#B45309]">
                        <span aria-hidden="true">&#8645;</span>
                        <span>Priority tickets are called first</span>
                      </span>
                    </div>

                    {data.waiting.length === 0 ? (
                      <EmptyState
                        surface="subtle"
                        size="compact"
                        icon="users"
                        title="No Visitors Waiting"
                        className="flex flex-col justify-center"
                      >
                        Issue a walk-in ticket using Stage 1, or wait for a visitor to take a ticket.
                      </EmptyState>
                    ) : (
                      <ol className="grid gap-2.5">
                        {data.waiting.map((t, i) => {
                          const staffNote = ticketNotes[t.ticket_no] || t.note || null;
                          return (
                            <li
                              key={t.ticket_id}
                              data-testid="waiting-ticket"
                              className="rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-3 transition-colors hover:border-slate-300"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-[#F4F5F8] px-1.5 font-sans text-xs font-bold tabular-nums text-[#55637A]">
                                    {i + 1}
                                  </span>
                                  <span className="font-sans text-sm font-semibold tabular-nums text-[#202938]">
                                    {t.ticket_no}
                                  </span>
                                  {t.skip_count > 0 ? (
                                    <StatusBadge variant="requeued">
                                      Re-queued
                                    </StatusBadge>
                                  ) : null}
                                </div>
                                <StatusBadge variant={t.lane === 'PRIORITY' ? 'priority' : 'regular'}>
                                  {laneLabel(t.lane)}
                                </StatusBadge>
                              </div>

                              <TicketRequestedServices ticket={t} variant="waiting" />

                              {staffNote ? (
                                <p className="mt-1.5 font-sans text-xs leading-snug break-words text-[#55637A]">
                                  Note: {staffNote}
                                </p>
                              ) : null}

                              <div className="mt-2.5 flex justify-end">
                                <button
                                  type="button"
                                  data-testid="queue-cancel-ticket-btn"
                                  aria-label={`Cancel or remove ticket ${t.ticket_no}`}
                                  onClick={() => openStaffCancelModal(t)}
                                  disabled={busy === t.ticket_id}
                                  className="inline-flex cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white px-2.5 py-1 font-sans text-xs font-semibold text-red-700 transition-colors hover:border-red-300 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  Cancel / Remove
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </section>
                </QueueWorkflowStage>
              </div>

              {/* Right Column: Stage 3 (Call Next) + Stage 4 (Called / Now Serving) */}
              <div data-testid="queue-workflow-right" className="flex min-w-0 flex-col gap-4">
                {/* Stage 3: Call Next */}
                <QueueWorkflowStage
                  stage={3}
                  eyebrow="Stage 3 of 5"
                  title="Call Next"
                  headingId="queue-call-next-heading"
                  tone={data.queue_empty ? 'muted' : 'default'}
                  data-testid="queue-stage-3"
                >
                  <div className="flex flex-col">
                    <div
                      className={`rounded-xl border border-[#E2E8F0] ${
                        data.queue_empty ? 'bg-white' : 'bg-[#F8FAFC]'
                      } px-4 py-4 text-center`}
                    >
                      <span className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                        Next Eligible Ticket
                      </span>
                      {data.waiting[0] ? (
                        <>
                          <p className="mt-1.5 font-sans text-3xl font-bold tabular-nums text-[#202938]">
                            {data.waiting[0].ticket_no}
                          </p>
                          <div className="mt-1.5 flex items-center justify-center">
                            <StatusBadge variant={data.waiting[0].lane === 'PRIORITY' ? 'priority' : 'regular'}>
                              {laneLabel(data.waiting[0].lane)} lane
                            </StatusBadge>
                          </div>
                        </>
                      ) : (
                        <p className="mt-1.5 font-sans text-sm font-semibold text-[#55637A]">
                          No one is waiting
                        </p>
                      )}
                    </div>

                    {data.waiting[0] ? (
                      <Button
                        data-testid="queue-call-next"
                        onClick={callNext}
                        disabled={busy === 'call'}
                        loading={busy === 'call'}
                        loadingLabel="Calling…"
                        className="mt-3.5 w-full"
                      >
                        Call {data.waiting[0].ticket_no}
                      </Button>
                    ) : (
                      <Button
                        data-testid="queue-call-next"
                        onClick={callNext}
                        disabled={busy === 'call'}
                        loading={busy === 'call'}
                        loadingLabel="Calling…"
                        variant="secondary"
                        className="mt-3.5 w-full"
                      >
                        Call Next Ticket
                      </Button>
                    )}
                  </div>
                </QueueWorkflowStage>

                {/* Stage 4: Now Serving */}
                <QueueWorkflowStage
                  stage={4}
                  eyebrow="Stage 4 of 5"
                  title="Called / Now Serving"
                  headingId="queue-called-heading"
                  data-testid="queue-stage-4"
                >
                  <section
                    aria-labelledby="queue-called-heading"
                    data-testid="queue-called-panel"
                    className="flex flex-col"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                            data.called.length > 0 ? 'bg-pup-maroon' : 'bg-slate-300'
                          }`}
                        />
                        <span className="font-sans text-xs font-medium text-[#55637A]">
                          {data.called.length > 0 ? `${data.called.length} active at counter` : 'Counter idle'}
                        </span>
                      </div>
                      <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 font-sans text-xs font-medium text-[#55637A]">
                        {activeWindowLabel}
                      </span>
                    </div>

                    {data.called.length === 0 ? (
                      <EmptyState
                        surface="subtle"
                        size="compact"
                        icon="clock"
                        title="No Ticket Currently Called"
                        className="flex flex-col justify-center"
                      >
                        {data.waiting.length === 0
                          ? 'The waiting queue is currently empty.'
                          : 'Use Stage 3 to call the next waiting visitor.'}
                      </EmptyState>
                    ) : (
                      <ul className="space-y-3">
                        {data.called.map((t) => {
                          const staffNote = ticketNotes[t.ticket_no] || t.note || null;
                          return (
                            <li
                              key={t.ticket_id}
                              data-testid="called-ticket"
                              className="rounded-xl border border-[#F3C5C5] bg-[#FDF2F2]/40 p-4"
                            >
                              <div className="flex flex-col gap-3">
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-sans text-2xl font-semibold tabular-nums text-pup-maroon">
                                      {t.ticket_no}
                                    </span>
                                    <StatusBadge variant={t.lane === 'PRIORITY' ? 'priority' : 'regular'}>
                                      {laneLabel(t.lane)}
                                    </StatusBadge>
                                  </div>

                                  <TicketRequestedServices ticket={t} variant="called" />

                                  {staffNote ? (
                                    <p className="mt-1.5 font-sans text-xs leading-snug break-words text-[#55637A]">
                                      Note: {staffNote}
                                    </p>
                                  ) : null}

                                  <p className="mt-2 font-sans text-xs text-[#55637A]">
                                    Called {formatDateTime(t.called_at) || '-'}
                                    {t.skip_count
                                      ? ` · skipped ${t.skip_count} time${t.skip_count === 1 ? '' : 's'}`
                                      : ''}
                                  </p>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    data-testid="queue-skip-btn"
                                    onClick={() => setConfirmSkipTarget(t)}
                                    disabled={busy === t.ticket_id}
                                    loading={busy === t.ticket_id}
                                    loadingLabel="Skipping…"
                                  >
                                    Skip (no-show)
                                  </Button>
                                  <Link
                                    href={buildStartTransactionHref(t)}
                                    data-testid="queue-start-transaction-link"
                                    className="btn btn-primary btn-sm"
                                  >
                                    Start Transaction
                                  </Link>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                </QueueWorkflowStage>
              </div>

              {/* Stage 5: Recently Served (Full-Width Bottom Section) */}
              <QueueWorkflowStage
                stage={5}
                eyebrow="Stage 5 of 5"
                title="Recently Served"
                headingId="queue-recently-served-heading"
                data-testid="queue-stage-5"
                className="w-full @3xl:col-span-2"
              >
                <section
                  aria-label="Recently served, skipped, and cancelled tickets"
                  data-testid="queue-history-section"
                  className="flex flex-col"
                >
                  <div
                    role="tablist"
                    aria-label="Queue history category"
                    data-testid="queue-history-filter"
                    className="mb-3 inline-flex w-fit flex-wrap gap-1 rounded-lg border border-[#E2E8F0] bg-[#F4F5F8] p-1"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={historyTab === 'ACTIVITY'}
                      data-testid="queue-history-tab-activity"
                      onClick={() => setHistoryTab('ACTIVITY')}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 font-sans text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon ${
                        historyTab === 'ACTIVITY'
                          ? 'bg-white font-semibold text-[#202938] shadow-2xs'
                          : 'font-medium text-[#55637A] hover:text-[#202938]'
                      }`}
                    >
                      <span>Served &amp; Skipped</span>
                      <span className="rounded-full bg-[#F4F5F8] px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#55637A]">
                        {officeHistory.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={historyTab === 'CANCELLED'}
                      data-testid="queue-history-tab-cancelled"
                      onClick={() => setHistoryTab('CANCELLED')}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 font-sans text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon ${
                        historyTab === 'CANCELLED'
                          ? 'bg-white font-semibold text-pup-maroon shadow-2xs'
                          : 'font-medium text-[#55637A] hover:text-[#202938]'
                      }`}
                    >
                      <span>Cancelled</span>
                      <span className="rounded-full bg-[#FDF2F2] px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-pup-maroon">
                        {cancelledHistory.length}
                      </span>
                    </button>
                  </div>

                  {historyTab === 'CANCELLED' ? (
                    <div data-testid="queue-cancelled-panel" className="space-y-3">
                      {cancelledHistory.length === 0 ? (
                        <EmptyState surface="subtle" size="compact" icon="clock" title="No Cancelled Tickets Today" className="flex flex-col justify-center">
                          Cancelled waiting tickets for this office are recorded separately here and never mixed with served or no-show records.
                        </EmptyState>
                      ) : (
                        <ul
                          data-testid="queue-cancelled-list"
                          className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white"
                        >
                          {cancelledHistory.map((item) => {
                            const serviceSummary = Array.isArray(item.services) && item.services.length > 0
                              ? item.services.map((s) => s.service_name).join(' · ')
                              : null;
                            return (
                              <li
                                key={item.ticket_id}
                                data-testid="queue-cancelled-row"
                                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                              >
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-sans text-sm font-bold tabular-nums text-[#202938]">
                                      {item.ticket_no}
                                    </span>
                                    <StatusBadge variant={item.lane === 'PRIORITY' ? 'priority' : 'regular'}>
                                      {laneLabel(item.lane)}
                                    </StatusBadge>
                                    <StatusBadge variant="cancelled">
                                      Cancelled
                                    </StatusBadge>
                                    <span className="inline-flex items-center rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-sans text-[11px] font-semibold text-[#55637A]">
                                      {item.cancelled_via === 'CLIENT' ? 'Cancelled by client' : 'Removed by staff'}
                                    </span>
                                  </div>
                                  {serviceSummary ? (
                                    <p className="font-sans text-xs font-medium text-[#202938]">
                                      Services: {serviceSummary}
                                    </p>
                                  ) : null}
                                  {item.cancel_reason ? (
                                    <p className="font-sans text-xs break-words text-[#55637A]">
                                      Reason: {item.cancel_reason}
                                    </p>
                                  ) : null}
                                </div>
                                <div className="shrink-0 font-sans text-xs tabular-nums text-[#55637A]">
                                  {item.cancelled_at ? formatDateTime(item.cancelled_at) : '-'}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  ) : (
                    <>
                      {officeHistory.length === 0 ? (
                        <EmptyState surface="subtle" size="compact" icon="clock" title="No Queue Activity Yet" className="flex flex-col justify-center">
                          No served or skipped tickets have been logged today yet.
                        </EmptyState>
                      ) : (
                        <ul className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white">
                          {officeHistory.slice(0, 3).map((item) => renderHistoryRow(item, !historyOpen))}
                        </ul>
                      )}

                      <button
                        type="button"
                        data-testid="queue-history-toggle"
                        aria-expanded={historyOpen}
                        onClick={() => setHistoryOpen((open) => !open)}
                        className="mt-3 flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-left font-sans text-xs font-semibold text-[#202938] transition-colors hover:bg-[#F4F5F8] focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
                      >
                        <span>
                          Recently served and skipped tickets ({officeHistory.length})
                        </span>
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 20 20"
                          className={`h-4 w-4 shrink-0 transition-transform ${historyOpen ? 'rotate-180' : ''}`}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="m5 8 5 5 5-5" />
                        </svg>
                      </button>

                      {historyOpen ? (
                        <div
                          data-testid="queue-history-panel"
                          className="mt-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 sm:p-4"
                        >
                          <p className="mb-2.5 font-sans text-[11px] text-[#55637A]">
                            Reinstate skipped visitors if they return.
                          </p>
                          {officeHistory.length === 0 ? (
                            <EmptyState surface="plain" size="compact" icon="clock" title="No Queue Activity Yet">
                              No served or skipped tickets have been logged today yet.
                            </EmptyState>
                          ) : (
                            <ul className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white">
                              {officeHistory.map((item) => renderHistoryRow(item, true))}
                            </ul>
                          )}
                        </div>
                      ) : null}
                    </>
                  )}
                </section>
              </QueueWorkflowStage>
            </div>
          </div>
        </>
      ) : null}

      {/* Confirmation Dialog for Skip (No-Show) */}
      <ConfirmDialog
        open={Boolean(confirmSkipTarget)}
        title="Skip no-show ticket?"
        message={
          confirmSkipTarget
            ? `Mark ${confirmSkipTarget.ticket_no} as a no-show and move it to the end of the ${laneLabel(confirmSkipTarget.lane).toLowerCase()} waiting line?`
            : ''
        }
        confirmLabel="Skip Ticket"
        onConfirm={() => skipConfirmed(confirmSkipTarget)}
        onCancel={() => setConfirmSkipTarget(null)}
      />

      {/* Confirmation Dialog for Reinstate */}
      <ConfirmDialog
        open={Boolean(confirmReinstateTarget)}
        title="Reinstate skipped visitor?"
        message={
          confirmReinstateTarget
            ? `Confirm that visitor ${confirmReinstateTarget.ticket_no} has returned to the counter and keep their ticket active in the waiting queue?`
            : ''
        }
        confirmLabel="Confirm Reinstate"
        onConfirm={() => reinstateConfirmed(confirmReinstateTarget)}
        onCancel={() => setConfirmReinstateTarget(null)}
      />

      {/* Confirmation Dialog for Staff Queue Ticket Cancellation / Removal */}
      <ConfirmDialog
        open={Boolean(confirmCancelTarget)}
        title="Cancel / Remove waiting ticket?"
        confirmLabel="Cancel Ticket"
        danger={true}
        busy={Boolean(confirmCancelTarget && busy === confirmCancelTarget.ticket_id)}
        busyLabel="Cancelling…"
        onConfirm={submitStaffCancel}
        onCancel={closeStaffCancelModal}
      >
        {confirmCancelTarget ? (
          <div className="space-y-3 font-sans text-xs text-[#202938]" data-testid="staff-cancel-modal-details">
            <div className="space-y-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                    Ticket number
                  </span>
                  <span className="text-lg font-bold tabular-nums text-pup-maroon">
                    {confirmCancelTarget.ticket_no}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <StatusBadge variant={confirmCancelTarget.lane === 'PRIORITY' ? 'priority' : 'regular'}>
                    {laneLabel(confirmCancelTarget.lane)}
                  </StatusBadge>
                  <StatusBadge variant="waiting">Waiting</StatusBadge>
                </div>
              </div>

              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                  Office
                </span>
                <span className="font-semibold">{activeOffice?.office_name || 'Assigned Office'}</span>
              </div>

              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                  Requested services
                </span>
                {Array.isArray(confirmCancelTarget.services) && confirmCancelTarget.services.length > 0 ? (
                  <ul className="mt-1 space-y-0.5">
                    {confirmCancelTarget.services.map((svc) => (
                      <li key={svc.service_id}>&bull; {svc.service_name}</li>
                    ))}
                  </ul>
                ) : (
                  <span className="text-[#55637A]">
                    {ticketNotes[confirmCancelTarget.ticket_no] || confirmCancelTarget.note || 'Walk-in queue ticket'}
                  </span>
                )}
              </div>
            </div>

            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-900">
              Cancelling removes this ticket from the active waiting queue while preserving its historical record, selected services, and audit trail.
            </p>

            <div>
              <label
                htmlFor="queue-cancel-reason"
                className="block text-[11px] font-bold uppercase tracking-wider text-[#55637A]"
              >
                Cancellation Reason *
              </label>
              <select
                id="queue-cancel-reason"
                data-testid="queue-cancel-reason-select"
                value={cancelReasonCode}
                disabled={busy === confirmCancelTarget.ticket_id}
                onChange={(e) => {
                  setCancelReasonCode(e.target.value);
                  setCancelTouched(true);
                  setCancelServerError(null);
                }}
                aria-invalid={Boolean(cancelReasonError && cancelReasonCode !== 'OTHER')}
                aria-describedby={cancelReasonError ? 'queue-cancel-error' : undefined}
                className="input select-chevron mt-1.5 text-sm"
              >
                <option value="">Select a reason...</option>
                {STAFF_CANCEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {cancelReasonCode === 'OTHER' ? (
              <div>
                <label
                  htmlFor="queue-cancel-explanation"
                  className="block text-[11px] font-bold uppercase tracking-wider text-[#55637A]"
                >
                  Explanation *
                </label>
                <textarea
                  id="queue-cancel-explanation"
                  data-testid="queue-cancel-explanation-input"
                  rows={3}
                  maxLength={480}
                  value={cancelExplanation}
                  disabled={busy === confirmCancelTarget.ticket_id}
                  onChange={(e) => {
                    setCancelExplanation(e.target.value);
                    setCancelTouched(true);
                    setCancelServerError(null);
                  }}
                  placeholder="Enter why this waiting ticket is being cancelled..."
                  aria-invalid={Boolean(cancelReasonError)}
                  aria-describedby={cancelReasonError ? 'queue-cancel-error' : undefined}
                  className="input mt-1.5 min-h-20 text-sm"
                />
                <p className="mt-1 text-[11px] text-[#55637A]">
                  {cancelExplanation.trim().length}/480
                </p>
              </div>
            ) : null}

            {cancelReasonError ? (
              <p id="queue-cancel-error" role="alert" className="text-xs font-medium text-red-700">
                {cancelReasonError}
              </p>
            ) : null}
          </div>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
