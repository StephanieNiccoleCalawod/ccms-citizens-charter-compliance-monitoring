'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ConfirmDialog from '../dialogs/ConfirmDialog.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import PublicHeader from '../layout/PublicHeader.js';
import StatusBadge from '../ui/StatusBadge.js';
import { fetchPublicServicesPage } from '../../lib/api/public-services.js';
import { cancelPublicTicket, getActivePublicTickets, takeTicket, updatePublicTickets } from '../../lib/api/queue.js';
import { formatDateTime } from '../../lib/ui/date-format.js';
import { getOrCreateDeviceToken } from '../../lib/ui/device-token.js';
import {
  PRIORITY_OPTIONS,
  addSelectedService,
  describeTakeFailure,
  groupServicesByOffice,
  laneLabel,
  removeSelectedService,
  replaceSelectedService,
} from '../../lib/ui/queue.js';

const SEARCH_DEBOUNCE_MS = 300;
const RESULTS_PAGE_SIZE = 8;

const PROCESSING_BADGE = {
  WAITING: { variant: 'info', label: 'Waiting in queue' },
  CALLED: { variant: 'warning', label: 'Called — Proceed to counter' },
  IN_PROGRESS: { variant: 'success', label: 'Being processed at counter' },
};

// Service-First Ticketing (CC039): a walk-in picks the SERVICE(s) they need, never picking an office directly —
// every service's responsible office is resolved and validated server-side. Same-office services share one queue
// ticket; services for different offices produce separate tickets linked under one visit_id. An anonymous browser
// token (lib/ui/device-token.js) enforces one active ticket per office and lets clients adjust WAITING selections
// without generating duplicate queue numbers.
export default function TakeTicketForm() {
  const searchParams = useSearchParams();
  const qrOfficeCode = searchParams.get('office');

  const [viewMode, setViewMode] = useState('create'); // 'create' | 'active' | 'edit'
  const [loadingActive, setLoadingActive] = useState(true);
  const [visitId, setVisitId] = useState(null);
  const [visitTickets, setVisitTickets] = useState([]);

  const [selectedServices, setSelectedServices] = useState([]);
  const [pickerMode, setPickerMode] = useState('add'); // 'closed' | 'add' | 'replace'
  const [replacingServiceId, setReplacingServiceId] = useState(null);
  const [qrFilterActive, setQrFilterActive] = useState(Boolean(qrOfficeCode));

  const [search, setSearch] = useState('');
  const [results, setResults] = useState({ items: [], loading: false, failed: false });
  const [priorityGroup, setPriorityGroup] = useState('');
  const [errors, setErrors] = useState({});
  const [banner, setBanner] = useState('');
  const [selectionNotice, setSelectionNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmUpdateOpen, setConfirmUpdateOpen] = useState(false);
  const [cancelTargetTicket, setCancelTargetTicket] = useState(null);
  const [operationNotice, setOperationNotice] = useState('');

  const searchInputRef = useRef(null);
  const busyRef = useRef(false); // set synchronously, so a double click or double Enter cannot send two requests

  const loadActiveTickets = useCallback(async ({ transitionToActive = true } = {}) => {
    const token = getOrCreateDeviceToken();
    if (!token) {
      setLoadingActive(false);
      return null;
    }
    try {
      const data = await getActivePublicTickets({ device_token: token });
      const tickets = Array.isArray(data?.tickets) ? data.tickets : [];
      setVisitId(data?.visit_id ?? null);
      setVisitTickets(tickets);
      if (tickets.length > 0 && transitionToActive) {
        setViewMode('active');
      } else if (tickets.length === 0 && !transitionToActive) {
        setViewMode('create');
      }
      return data;
    } catch {
      return null;
    } finally {
      setLoadingActive(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const token = getOrCreateDeviceToken();
    if (!token) {
      Promise.resolve().then(() => active && setLoadingActive(false));
      return () => { active = false; };
    }
    getActivePublicTickets({ device_token: token })
      .then((data) => {
        if (!active) return;
        const tickets = Array.isArray(data?.tickets) ? data.tickets : [];
        setVisitId(data?.visit_id ?? null);
        setVisitTickets(tickets);
        if (tickets.length > 0) setViewMode('active');
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingActive(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (viewMode !== 'active') return undefined;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        loadActiveTickets({ transitionToActive: false });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [viewMode, loadActiveTickets]);

  const effectiveQrFilter = qrFilterActive && qrOfficeCode ? qrOfficeCode : undefined;

  useEffect(() => {
    if (viewMode === 'active' || pickerMode === 'closed') return undefined;
    let active = true;
    const timer = setTimeout(() => {
      setResults((r) => ({ ...r, loading: true, failed: false }));
      fetchPublicServicesPage(search.trim() || undefined, 1, RESULTS_PAGE_SIZE, undefined, effectiveQrFilter)
        .then((data) => active && setResults({ items: data?.items ?? [], loading: false, failed: false }))
        .catch(() => active && setResults({ items: [], loading: false, failed: true }));
    }, SEARCH_DEBOUNCE_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [search, viewMode, pickerMode, effectiveQrFilter]);

  const activeTicketsForGrouping = useMemo(
    () => (viewMode === 'edit' ? visitTickets : []),
    [viewMode, visitTickets],
  );

  const summary = useMemo(
    () => groupServicesByOffice(selectedServices, activeTicketsForGrouping),
    [selectedServices, activeTicketsForGrouping],
  );

  const selectedIds = useMemo(
    () => new Set(selectedServices.map((s) => s.service_id)),
    [selectedServices],
  );

  const replacingTarget = useMemo(
    () => selectedServices.find((s) => s.service_id === replacingServiceId) ?? null,
    [selectedServices, replacingServiceId],
  );

  const replaceRestrictedToOffice = useMemo(() => {
    if (pickerMode !== 'replace' || !replacingTarget || viewMode !== 'edit') return null;
    const targetOfficeLower = String(replacingTarget.office_name ?? '').trim().toLowerCase();
    const officeGroup = summary.groups.find((g) => g.officeKey === targetOfficeLower);
    if (officeGroup?.existingTicket && officeGroup.existingTicket.editable !== false && officeGroup.services.length <= 1) {
      return officeGroup.officeName;
    }
    return null;
  }, [pickerMode, replacingTarget, viewMode, summary.groups]);

  const waitingTickets = useMemo(
    () => visitTickets.filter((t) => t.processing_state === 'WAITING' && t.cancellable !== false),
    [visitTickets],
  );
  const hasAnyEditableTicket = waitingTickets.length > 0 || visitTickets.some((t) => t.editable !== false);

  function focusSearchSoon() {
    setTimeout(() => {
      searchInputRef.current?.focus();
    }, 0);
  }

  function openAddPicker() {
    setReplacingServiceId(null);
    setPickerMode('add');
    setSearch('');
    setSelectionNotice('');
    focusSearchSoon();
  }

  function openReplacePicker(service) {
    setReplacingServiceId(service.service_id);
    setPickerMode('replace');
    setSearch('');
    setSelectionNotice(`Select a replacement for ${service.service_name}.`);
    focusSearchSoon();
  }

  function handleSelectOption(option) {
    setErrors((e) => ({ ...e, service_id: undefined }));
    setBanner('');

    if (pickerMode === 'replace' && replacingServiceId) {
      const targetName = replacingTarget?.service_name ?? 'selected service';
      const outcome = replaceSelectedService(selectedServices, replacingServiceId, option);
      if (outcome.duplicate) {
        setSelectionNotice(`${option.service_name} is already in your selected services.`);
        return;
      }
      setSelectedServices(outcome.items);
      setReplacingServiceId(null);
      setPickerMode('closed');
      setSearch('');
      setSelectionNotice(`Replaced ${targetName} with ${option.service_name}.`);
      return;
    }

    const wasEmpty = selectedServices.length === 0;
    const outcome = addSelectedService(selectedServices, option);
    if (outcome.duplicate) {
      setSelectionNotice(`${option.service_name} is already selected.`);
      return;
    }
    setSelectedServices(outcome.items);
    setSelectionNotice(`Added ${option.service_name} (${option.office_name}).`);
    if (wasEmpty) {
      setPickerMode('closed');
      setSearch('');
    }
  }

  function handleRemoveService(service, officeGroup) {
    setErrors((e) => ({ ...e, service_id: undefined }));
    setBanner('');

    if (viewMode === 'edit' && officeGroup?.existingTicket) {
      if (officeGroup.existingTicket.editable === false) {
        setSelectionNotice(
          `Ticket ${officeGroup.existingTicket.ticket_no} is already being processed. Please approach staff to change its services.`,
        );
        return;
      }
      if (officeGroup.services.length <= 1) {
        setSelectionNotice(
          `Issued ticket ${officeGroup.existingTicket.ticket_no} must keep at least one service. Use Change to replace it with another service at ${officeGroup.officeName}.`,
        );
        return;
      }
    }

    const next = removeSelectedService(selectedServices, service.service_id);
    setSelectedServices(next);
    if (replacingServiceId === service.service_id) {
      setReplacingServiceId(null);
      setPickerMode(next.length === 0 ? 'add' : 'closed');
    } else if (next.length === 0) {
      setPickerMode('add');
    }
    setSelectionNotice(
      next.length === 0
        ? 'All services removed. Select at least one service to issue a ticket.'
        : `Removed ${service.service_name}.`,
    );
  }

  function enterEditMode() {
    const initialServices = [];
    const seen = new Set();
    for (const ticket of visitTickets) {
      for (const svc of ticket.services ?? []) {
        if (seen.has(svc.service_id)) continue;
        seen.add(svc.service_id);
        initialServices.push({
          service_id: svc.service_id,
          service_name: svc.service_name,
          office_name: ticket.office_name,
        });
      }
    }
    setSelectedServices(initialServices);
    setBanner('');
    setErrors({});
    setSelectionNotice('');
    setOperationNotice('');
    setReplacingServiceId(null);
    setSearch('');
    setPickerMode(hasAnyEditableTicket ? 'closed' : 'add');
    setViewMode('edit');
  }

  function cancelEditMode() {
    setConfirmUpdateOpen(false);
    setBanner('');
    setErrors({});
    setSelectionNotice('');
    setReplacingServiceId(null);
    setPickerMode('closed');
    setViewMode('active');
  }

  async function submitCreate(event) {
    event.preventDefault();
    if (busyRef.current) return;
    setBanner('');
    setOperationNotice('');
    if (selectedServices.length === 0) {
      setErrors({ service_id: 'Choose at least one service.' });
      setPickerMode('add');
      return;
    }
    setErrors({});
    busyRef.current = true;
    setBusy(true);
    try {
      const response = await takeTicket({
        service_ids: selectedServices.map((s) => s.service_id),
        priority_group: priorityGroup,
        qr_office_code: effectiveQrFilter,
        device_token: getOrCreateDeviceToken(),
      });
      const tickets = Array.isArray(response?.tickets) && response.tickets.length > 0 ? response.tickets : [response];
      setVisitId(response?.visit_id ?? tickets[0]?.visit_id ?? null);
      setVisitTickets(tickets);
      setOperationNotice(
        tickets.length > 1
          ? `Issued ${tickets.length} office tickets linked to your visit.`
          : `Ticket ${tickets[0]?.ticket_no ?? ''} issued.`,
      );
      setViewMode('active');
    } catch (failure) {
      const { message, fields } = describeTakeFailure(failure);
      if (failure?.status === 409 && failure?.code === 'DUPLICATE_DEVICE_TICKET') {
        const refreshed = await loadActiveTickets({ transitionToActive: true });
        if (refreshed?.tickets?.length > 0) {
          setOperationNotice(message);
          return;
        }
      }
      setBanner(message);
      setErrors(fields);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function requestSaveChanges(event) {
    event.preventDefault();
    setBanner('');
    if (selectedServices.length === 0) {
      setErrors({ service_id: 'Choose at least one service.' });
      setPickerMode('add');
      return;
    }
    setErrors({});
    setConfirmUpdateOpen(true);
  }

  async function confirmSaveChanges() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setBanner('');
    try {
      const response = await updatePublicTickets({
        service_ids: selectedServices.map((s) => s.service_id),
        visit_id: visitId,
        qr_office_code: effectiveQrFilter,
        device_token: getOrCreateDeviceToken(),
      });
      const tickets = Array.isArray(response?.tickets) && response.tickets.length > 0 ? response.tickets : [response];
      setVisitId(response?.visit_id ?? tickets[0]?.visit_id ?? null);
      setVisitTickets(tickets);
      setConfirmUpdateOpen(false);
      setOperationNotice('Your queue ticket services have been updated.');
      setViewMode('active');
    } catch (failure) {
      setConfirmUpdateOpen(false);
      const { message, fields } = describeTakeFailure(failure);
      if (
        (failure?.status === 409 && ['TICKET_NOT_EDITABLE', 'TICKET_ALREADY_CALLED', 'TICKET_IN_PROGRESS', 'TICKET_ALREADY_CANCELLED', 'VISIT_MISMATCH'].includes(failure?.code))
        || failure?.status === 404
      ) {
        await loadActiveTickets({ transitionToActive: true });
      }
      setBanner(message);
      setErrors(fields);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function confirmCancelClientTicket() {
    if (!cancelTargetTicket || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setBanner('');
    const cancelledNo = cancelTargetTicket.ticket_no;
    const cancelledOffice = cancelTargetTicket.office_name;
    try {
      const response = await cancelPublicTicket({
        ticket_no: cancelledNo,
        visit_id: visitId,
        device_token: getOrCreateDeviceToken(),
      });
      const remaining = Array.isArray(response?.tickets) ? response.tickets : [];
      setCancelTargetTicket(null);
      setVisitId(response?.visit_id ?? null);
      setVisitTickets(remaining);
      if (remaining.length > 0) {
        setOperationNotice(
          `Ticket ${cancelledNo} (${cancelledOffice}) was cancelled and removed from the active queue. Your other active office ticket(s) remain unchanged.`,
        );
        setViewMode('active');
      } else {
        setSelectedServices([]);
        setPickerMode('add');
        setReplacingServiceId(null);
        setSearch('');
        setErrors({});
        setSelectionNotice('');
        setOperationNotice(
          `Ticket ${cancelledNo} has been cancelled and removed from the active waiting queue. You can request a new ticket below if needed.`,
        );
        setViewMode('create');
      }
    } catch (failure) {
      setCancelTargetTicket(null);
      const { message } = describeTakeFailure(failure);
      await loadActiveTickets({ transitionToActive: true });
      setBanner(message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const priorityLabel = useMemo(() => {
    if (viewMode === 'edit') {
      const activeLane = visitTickets.find((t) => t.lane === 'PRIORITY')?.lane ?? visitTickets[0]?.lane ?? 'REGULAR';
      return activeLane === 'PRIORITY' ? 'Priority (preserved)' : 'Regular (preserved)';
    }
    const match = PRIORITY_OPTIONS.find((o) => o.value === priorityGroup);
    return priorityGroup ? `${laneLabel('PRIORITY')} (${match?.label ?? priorityGroup})` : 'Regular';
  }, [viewMode, visitTickets, priorityGroup]);

  return (
    <div className="min-h-screen bg-slate-50">
      <PublicHeader />
      <main className="mx-auto max-w-2xl px-4 py-8">
        <div className="mb-4">
          <Link
            href="/"
            data-testid="queue-take-back-link"
            className="inline-flex items-center gap-2 rounded text-sm font-semibold text-pup-maroon hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon focus-visible:ring-offset-2"
          >
            <span aria-hidden="true">&larr;</span> Back
          </Link>
        </div>

        {loadingActive ? (
          <section className="card p-6 text-center text-sm text-slate-600" aria-live="polite">
            Checking your active queue tickets…
          </section>
        ) : viewMode === 'active' && visitTickets.length > 0 ? (
          <section className="card space-y-5 p-6" role="status" data-testid="ticket-done">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold text-maroon-950">
                  {visitTickets.length > 1 ? 'Your active queue tickets' : 'Your active queue ticket'}
                </h1>
                <p className="mt-1 text-xs text-slate-600">
                  One active ticket is maintained per office for this browser to prevent duplicate numbers.
                </p>
              </div>
              <button
                type="button"
                data-testid="refresh-ticket-status-btn"
                onClick={() => loadActiveTickets({ transitionToActive: true })}
                className="btn-secondary btn-sm"
              >
                Refresh status
              </button>
            </div>

            <ErrorBanner message={banner} onDismiss={() => setBanner('')} />

            {operationNotice ? (
              <div
                data-testid="take-operation-notice"
                role="status"
                className="flex items-start justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-left text-xs font-medium text-emerald-800"
              >
                <span>{operationNotice}</span>
                <button
                  type="button"
                  onClick={() => setOperationNotice('')}
                  aria-label="Dismiss notice"
                  className="shrink-0 font-bold text-emerald-700 hover:text-emerald-900"
                >
                  &times;
                </button>
              </div>
            ) : null}

            <div className="space-y-3">
              {visitTickets.map((t) => {
                const badge = PROCESSING_BADGE[t.processing_state] ?? PROCESSING_BADGE.WAITING;
                const locked = t.editable === false;
                return (
                  <div
                    key={t.ticket_no}
                    data-testid="active-ticket-card"
                    className={`rounded-xl border p-4 text-left ${
                      locked ? 'border-[#F3C5C5] bg-[#FDF2F2]/35' : 'border-[#E2E8F0] bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                          {t.office_name}
                        </p>
                        <p
                          className="mt-1 text-4xl font-bold tracking-wide text-maroon-900 tabular-nums"
                          data-testid="ticket-number"
                        >
                          {t.ticket_no}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1.5">
                        <StatusBadge variant={badge.variant} data-testid="ticket-status-badge">
                          {badge.label}
                        </StatusBadge>
                        <StatusBadge variant={t.lane === 'PRIORITY' ? 'priority' : 'regular'}>
                          {laneLabel(t.lane)} line
                        </StatusBadge>
                      </div>
                    </div>

                    <p className="mt-2 text-xs text-slate-600">
                      {t.processing_state === 'WAITING'
                        ? t.waiting_ahead > 0
                          ? `${t.waiting_ahead} ahead of you in the ${laneLabel(t.lane).toLowerCase()} queue.`
                          : 'You are next in line.'
                        : t.processing_state === 'CALLED'
                          ? 'Your number has been called. Please proceed to the office counter.'
                          : 'Your request is currently being processed by counter staff.'}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Issued {formatDateTime(t.issued_at) || '-'} (Philippine time)
                    </p>

                    {Array.isArray(t.services) && t.services.length > 0 ? (
                      <div className="mt-3 border-t border-[#E2E8F0] pt-2.5">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                          Selected services ({t.services.length})
                        </p>
                        <ul className="mt-1.5 space-y-1">
                          {t.services.map((svc) => (
                            <li key={svc.service_id} className="flex items-center gap-2 text-xs font-medium text-[#202938]">
                              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-pup-maroon" />
                              <span>{svc.service_name}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {locked ? (
                      <div
                        data-testid="ticket-locked-notice"
                        className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                      >
                        {t.processing_state === 'CALLED'
                          ? 'This ticket has already been called. Online modification or cancellation is not permitted — please approach the office staff at the counter for assistance.'
                          : 'Transaction processing for this ticket has already started. Online modification or cancellation is not permitted — please approach the office staff for assistance.'}
                      </div>
                    ) : visitTickets.length > 1 ? (
                      <div className="mt-3 flex justify-end border-t border-[#E2E8F0] pt-2.5">
                        <button
                          type="button"
                          data-testid={`cancel-ticket-card-${t.ticket_no}`}
                          onClick={() => { setBanner(''); setCancelTargetTicket(t); }}
                          disabled={busy}
                          className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:border-red-300 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-1 disabled:opacity-50"
                        >
                          Cancel {t.ticket_no}
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {visitTickets.some((t) => t.processing_state === 'WAITING') ? (
              <p className="text-xs text-slate-500">
                Please wait for your number to be called. If you are not at the counter within 3 minutes of the call, your number moves to the end of the line.
              </p>
            ) : null}

            <div className="flex flex-col items-stretch gap-2.5 border-t border-[#E2E8F0] pt-4 sm:items-start">
              {hasAnyEditableTicket ? (
                <button
                  type="button"
                  data-testid="edit-waiting-ticket-btn"
                  onClick={enterEditMode}
                  disabled={busy}
                  className="btn-primary w-full sm:w-auto"
                >
                  Add, Remove, or Change Services
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="add-other-office-service-btn"
                  onClick={enterEditMode}
                  disabled={busy}
                  className="btn-secondary w-full sm:w-auto"
                >
                  Add Service for Another Office
                </button>
              )}

              {waitingTickets.length > 0 ? (
                <button
                  type="button"
                  data-testid="cancel-waiting-ticket-btn"
                  onClick={() => { setBanner(''); setCancelTargetTicket(waitingTickets[0]); }}
                  disabled={busy}
                  className="inline-flex w-full cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 transition-colors hover:border-red-300 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                >
                  Cancel Ticket
                </button>
              ) : (
                <p className="text-xs text-slate-500" data-testid="cancel-unavailable-notice">
                  Tickets that have already been called or started at a counter cannot be cancelled online. Please approach office staff for assistance.
                </p>
              )}

              {visitId && visitTickets.length > 1 ? (
                <span className="text-[11px] text-slate-500">
                  All {visitTickets.length} office tickets are linked under one visit. Cancelling one office ticket does not cancel the others.
                </span>
              ) : null}
            </div>
          </section>
        ) : (
          <form
            className="card space-y-5 p-6"
            onSubmit={viewMode === 'edit' ? requestSaveChanges : submitCreate}
            noValidate
            data-testid="take-ticket-form"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold text-maroon-950">
                  {viewMode === 'edit' ? 'Update your requested services' : 'Take a queue number'}
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  {viewMode === 'edit'
                    ? 'Update services on waiting tickets or add a service for another office. Tickets already called or in progress stay locked.'
                    : 'Select one or more services. No account and no personal details are needed.'}
                </p>
              </div>
              {viewMode === 'edit' ? (
                <button type="button" className="btn-secondary btn-sm" onClick={cancelEditMode}>
                  Back to ticket
                </button>
              ) : null}
            </div>

            <ErrorBanner message={banner} onDismiss={() => setBanner('')} />

            {operationNotice ? (
              <div
                data-testid="take-operation-notice"
                role="status"
                className="flex items-start justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-left text-xs font-medium text-emerald-800"
              >
                <span>{operationNotice}</span>
                <button
                  type="button"
                  onClick={() => setOperationNotice('')}
                  aria-label="Dismiss notice"
                  className="shrink-0 font-bold text-emerald-700 hover:text-emerald-900"
                >
                  &times;
                </button>
              </div>
            ) : null}

            {/* Dedicated Selected Services Section */}
            <section
              aria-labelledby="selected-services-heading"
              data-testid="selected-services-section"
              className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 id="selected-services-heading" className="text-xs font-bold uppercase tracking-wider text-[#202938]">
                    Selected Services
                  </h2>
                  <span
                    data-testid="selected-services-count"
                    className="inline-flex items-center rounded-full border border-[#F3C5C5] bg-[#FDF2F2] px-2.5 py-0.5 text-xs font-bold tabular-nums text-pup-maroon"
                  >
                    {summary.totalServices} selected
                  </span>
                </div>
                {pickerMode === 'closed' ? (
                  <button
                    type="button"
                    data-testid="add-another-service-btn"
                    onClick={openAddPicker}
                    className="btn-outline btn-sm"
                  >
                    + Add Another Service
                  </button>
                ) : null}
              </div>

              {selectionNotice ? (
                <p className="text-xs font-medium text-pup-maroon" role="status" aria-live="polite">
                  {selectionNotice}
                </p>
              ) : null}

              {summary.totalServices === 0 ? (
                <p className="rounded-lg border border-dashed border-[#CBD5E1] bg-white px-3.5 py-3 text-xs text-slate-600">
                  No services selected yet. Search below and select at least one service to continue.
                </p>
              ) : (
                <div className="space-y-3">
                  {summary.groups.map((group) => {
                    const locked = group.action === 'LOCKED';
                    return (
                      <div
                        key={group.officeKey}
                        data-testid="selected-office-group"
                        className="rounded-lg border border-[#E2E8F0] bg-white p-3"
                      >
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2">
                          <span className="text-xs font-bold text-[#202938]">
                            {group.officeName}
                          </span>
                          {group.action === 'UPDATE' && group.existingTicket ? (
                            <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                              Updates {group.existingTicket.ticket_no}
                            </span>
                          ) : group.action === 'LOCKED' && group.existingTicket ? (
                            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                              Locked ({group.existingTicket.ticket_no})
                            </span>
                          ) : (
                            <span className="rounded-full border border-[#F3C5C5] bg-[#FDF2F2] px-2 py-0.5 text-[11px] font-semibold text-pup-maroon">
                              1 ticket ({group.services.length} {group.services.length === 1 ? 'service' : 'services'})
                            </span>
                          )}
                        </div>

                        <ul className="space-y-2">
                          {group.services.map((svc) => (
                            <li
                              key={svc.service_id}
                              data-testid="selected-service-item"
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#FDF2F2]/35 px-3 py-2.5"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                                    <span aria-hidden="true">&#10003;</span>
                                    Selected
                                  </span>
                                  <span className="text-sm font-semibold text-[#202938]" data-testid="q-service-chosen">
                                    {svc.service_name}
                                  </span>
                                </div>
                                <p className="mt-0.5 text-xs text-[#64748B]">{svc.office_name}</p>
                              </div>

                              {!locked ? (
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <button
                                    type="button"
                                    data-testid={`change-service-${svc.service_id}`}
                                    onClick={() => openReplacePicker(svc)}
                                    className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold text-pup-maroon hover:border-pup-maroon focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
                                  >
                                    Change
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Remove ${svc.service_name}`}
                                    data-testid={`remove-service-${svc.service_id}`}
                                    onClick={() => handleRemoveService(svc, group)}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#E2E8F0] bg-white text-xs font-bold text-slate-600 hover:border-red-300 hover:bg-red-50 hover:text-red-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
                                  >
                                    &times;
                                  </button>
                                </div>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Searchable Service Picker (Add or Replace) */}
            {pickerMode !== 'closed' ? (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="q-service" className="label">
                    {pickerMode === 'replace' ? 'Replace service *' : 'Service *'}
                  </label>
                  <div className="flex items-center gap-3">
                    {qrOfficeCode ? (
                      <button
                        type="button"
                        onClick={() => setQrFilterActive((prev) => !prev)}
                        className="text-xs font-semibold text-pup-maroon hover:underline"
                      >
                        {qrFilterActive ? 'Show services from all offices' : `Filter to ${qrOfficeCode}`}
                      </button>
                    ) : null}
                    {selectedServices.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => { setPickerMode('closed'); setReplacingServiceId(null); }}
                        className="text-xs font-semibold text-slate-600 hover:text-[#202938] hover:underline"
                      >
                        Done
                      </button>
                    ) : null}
                  </div>
                </div>
                <p className="mb-1.5 text-xs text-ink-muted">
                  {pickerMode === 'replace' && replacingTarget
                    ? `Replacing "${replacingTarget.service_name}". Select a different service below.`
                    : 'Search and select the service(s) you need today.'}
                </p>
                {replaceRestrictedToOffice ? (
                  <p className="mb-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
                    Because this ticket is already issued, replacement is limited to services at {replaceRestrictedToOffice}. Use Add Another Service for other offices.
                  </p>
                ) : null}

                <input
                  ref={searchInputRef}
                  id="q-service"
                  type="text"
                  className="input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by service name, e.g. Transcript of Records"
                  aria-invalid={Boolean(errors.service_id)}
                  aria-describedby={errors.service_id ? 'q-service-error' : undefined}
                  autoComplete="off"
                />

                <ul className="mt-1.5 divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] bg-white" data-testid="q-service-results">
                  {results.loading ? (
                    <li className="px-3.5 py-3 text-sm text-slate-500">Searching…</li>
                  ) : results.failed ? (
                    <li className="px-3.5 py-3 text-sm text-red-700">The list of services could not be loaded. Please reload the page.</li>
                  ) : results.items.length === 0 ? (
                    <li className="px-3.5 py-3 text-sm text-slate-500">No matching services found.</li>
                  ) : (
                    results.items.map((s) => {
                      const alreadySelected = selectedIds.has(s.service_id);
                      const lockedOfficeMismatch = Boolean(
                        replaceRestrictedToOffice
                        && String(s.office_name ?? '').trim().toLowerCase() !== replaceRestrictedToOffice.toLowerCase(),
                      );
                      const disabledOption = alreadySelected || lockedOfficeMismatch;
                      return (
                        <li key={s.service_id}>
                          <button
                            type="button"
                            data-testid="q-service-option"
                            disabled={disabledOption}
                            className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left focus:outline-none ${
                              disabledOption
                                ? 'cursor-not-allowed bg-slate-50/70 opacity-70'
                                : 'cursor-pointer hover:bg-[#FDF2F2]/40 focus-visible:bg-[#FDF2F2]/60'
                            }`}
                            onClick={() => handleSelectOption(s)}
                          >
                            <div className="min-w-0">
                              <span className="block text-sm font-semibold text-[#202938]">{s.service_name}</span>
                              <span className="block text-xs text-[#64748B]">{s.office_name}</span>
                            </div>
                            {alreadySelected ? (
                              <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                Selected
                              </span>
                            ) : lockedOfficeMismatch ? (
                              <span className="shrink-0 text-[11px] text-slate-500">
                                Different office
                              </span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })
                  )}
                </ul>
              </div>
            ) : null}

            {errors.service_id ? <p id="q-service-error" className="text-xs text-red-700">{errors.service_id}</p> : null}
            {errors.qr_office_code ? <p className="text-xs text-red-700">{errors.qr_office_code}</p> : null}

            {viewMode === 'create' ? (
              <fieldset>
                <legend className="label">Priority line</legend>
                <p className="mb-2 text-xs text-slate-500">Senior citizens, persons with disability and pregnant women are served first. Choose one only if it applies to you; you may be asked to show proof at the counter.</p>
                <div className="space-y-1">
                  {PRIORITY_OPTIONS.map((option) => (
                    <label key={option.value || 'none'} className="flex items-center gap-2 text-sm text-slate-800">
                      <input type="radio" name="priority_group" value={option.value} checked={priorityGroup === option.value} onChange={() => setPriorityGroup(option.value)} />
                      {option.label}
                    </label>
                  ))}
                </div>
                {errors.priority_group ? <p className="mt-1 text-xs text-red-700">{errors.priority_group}</p> : null}
              </fieldset>
            ) : null}

            {/* Pre-Submit Summary Box */}
            {summary.totalServices > 0 ? (
              <section
                aria-label="Ticket issuance summary"
                data-testid="ticket-summary-box"
                className="rounded-xl border border-[#F3C5C5] bg-[#FDF2F2]/40 p-4 text-xs text-[#202938]"
              >
                <p className="font-bold uppercase tracking-wider text-pup-maroon">Summary</p>
                <dl className="mt-2 grid gap-1.5 sm:grid-cols-2">
                  <div>
                    <dt className="text-[#64748B]">Selected services</dt>
                    <dd className="font-semibold">{summary.totalServices} ({summary.totalOffices} {summary.totalOffices === 1 ? 'office' : 'offices'})</dd>
                  </div>
                  <div>
                    <dt className="text-[#64748B]">Classification</dt>
                    <dd className="font-semibold">{priorityLabel}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-[#64748B]">Tickets</dt>
                    <dd className="font-semibold">
                      {viewMode === 'edit'
                        ? [
                            summary.ticketsToUpdate > 0 ? `${summary.ticketsToUpdate} existing ticket(s) to update` : null,
                            summary.ticketsToCreate > 0 ? `${summary.ticketsToCreate} new office ticket(s) to generate` : null,
                          ].filter(Boolean).join(' · ') || 'No new tickets'
                        : `${summary.ticketsToCreate} office ${summary.ticketsToCreate === 1 ? 'ticket' : 'tickets'} will be generated`}
                    </dd>
                  </div>
                </dl>
              </section>
            ) : null}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                data-testid="take-ticket-submit"
                className="btn-primary"
                disabled={busy}
                aria-busy={busy || undefined}
              >
                {busy
                  ? (viewMode === 'edit' ? 'Saving changes…' : 'Getting your number…')
                  : (viewMode === 'edit' ? 'Review & Save Changes' : summary.ticketsToCreate > 1 ? `Get ${summary.ticketsToCreate} queue numbers` : 'Get a number')}
              </button>
              {viewMode === 'edit' ? (
                <button type="button" className="btn-secondary" onClick={cancelEditMode} disabled={busy}>
                  Cancel
                </button>
              ) : null}
            </div>
          </form>
        )}
      </main>

      <ConfirmDialog
        open={confirmUpdateOpen}
        title="Confirm changes to your queue ticket?"
        confirmLabel="Save Changes"
        busy={busy}
        busyLabel="Saving changes…"
        onConfirm={confirmSaveChanges}
        onCancel={() => setConfirmUpdateOpen(false)}
      >
        <div className="space-y-3 text-xs text-slate-700">
          <p>
            Review your updated selections before saving. Existing WAITING tickets will keep their ticket numbers, and any new office added will receive a linked ticket under the same visit.
          </p>
          <ul className="space-y-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            {summary.groups.map((group) => (
              <li key={group.officeKey}>
                <span className="font-bold text-[#202938]">{group.officeName}:</span>{' '}
                <span>{group.services.map((s) => s.service_name).join(', ')}</span>
              </li>
            ))}
          </ul>
          <p className="font-semibold text-[#202938]">
            Classification: {priorityLabel}
          </p>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(cancelTargetTicket)}
        title="Cancel your queue ticket?"
        cancelLabel="Keep Ticket"
        confirmLabel="Yes, Cancel Ticket"
        danger={true}
        busy={busy}
        busyLabel="Cancelling ticket…"
        onConfirm={confirmCancelClientTicket}
        onCancel={() => setCancelTargetTicket(null)}
      >
        {cancelTargetTicket ? (
          <div className="space-y-3 text-xs text-slate-700" data-testid="client-cancel-modal-details">
            {waitingTickets.length > 1 ? (
              <fieldset className="space-y-1.5">
                <legend className="text-[11px] font-bold uppercase tracking-wider text-[#55637A]">
                  Waiting ticket to cancel
                </legend>
                <div className="space-y-1.5">
                  {waitingTickets.map((wt) => (
                    <label
                      key={wt.ticket_no}
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                        cancelTargetTicket.ticket_no === wt.ticket_no
                          ? 'border-pup-maroon bg-[#FDF2F2]/40'
                          : 'border-[#E2E8F0] bg-white'
                      }`}
                    >
                      <span className="flex items-center gap-2 font-semibold text-[#202938]">
                        <input
                          type="radio"
                          name="cancel_ticket_choice"
                          value={wt.ticket_no}
                          checked={cancelTargetTicket.ticket_no === wt.ticket_no}
                          onChange={() => setCancelTargetTicket(wt)}
                        />
                        <span className="tabular-nums">{wt.ticket_no}</span>
                      </span>
                      <span className="text-[11px] text-[#55637A]">{wt.office_name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}

            <div className="space-y-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                    Ticket number
                  </span>
                  <span className="font-sans text-lg font-bold tabular-nums text-pup-maroon">
                    {cancelTargetTicket.ticket_no}
                  </span>
                </div>
                <StatusBadge variant="waiting">
                  {PROCESSING_BADGE[cancelTargetTicket.processing_state]?.label ?? 'Waiting in queue'}
                </StatusBadge>
              </div>

              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                  Assigned office
                </span>
                <span className="font-semibold text-[#202938]">
                  {cancelTargetTicket.office_name}
                </span>
              </div>

              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                  Selected services
                </span>
                {Array.isArray(cancelTargetTicket.services) && cancelTargetTicket.services.length > 0 ? (
                  <ul className="mt-1 space-y-0.5 text-[#202938]">
                    {cancelTargetTicket.services.map((svc) => (
                      <li key={svc.service_id}>&bull; {svc.service_name}</li>
                    ))}
                  </ul>
                ) : (
                  <span className="text-[#55637A]">Walk-in service ticket</span>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-red-900">
              <p className="font-semibold">
                Cancelling removes this ticket from the active waiting queue.
              </p>
              <p className="mt-1 text-red-800">
                Your cancelled ticket record will be preserved in queue history, and this browser will be able to request a new queue ticket for {cancelTargetTicket.office_name} if needed later.
              </p>
              {visitTickets.length > 1 ? (
                <p className="mt-1 font-medium text-red-800">
                  Note: Cancelling {cancelTargetTicket.ticket_no} only cancels your ticket at {cancelTargetTicket.office_name} and does not cancel your sibling office ticket(s).
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
