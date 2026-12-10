'use client';

import { isSelectable, recordOption } from '../../lib/ui/record-status.js';
import RecordOption from '../forms/RecordOption.js';
import SubmitButton from '../../components/ui/SubmitButton.js';
import { showActionFailure, showActionSuccess, showInvalidForm } from '../../lib/ui/action-result.js';
import { FieldError, RequiredLegend, RequiredMark } from '../forms/Field.js';
import SearchableSelect from '../forms/SearchableSelect.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { notify } from '../../lib/ui/notify.js';
import { CONFIRM } from '../../lib/ui/tier1-confirm.js';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ROLES } from 'ccms-shared/roles';
import StatusBanner from '../feedback/StatusBanner.js';
import ConfirmDialog from '../dialogs/ConfirmDialog.js';
import { classificationLabel } from '../../lib/api/catalogue.js';
import { getServiceStandardAsOf, listRecordsOnDate } from '../../lib/api/backdate.js';
import { getSettings, listCounters } from '../../lib/api/operations.js';
import { checkWorkingNow } from '../../lib/api/working-time.js';
import { getServiceDetail, getServiceStandard, listOpenTransactions, listSelectableServices, postTransaction } from '../../lib/api/transactions.js';
import { getCachedMe } from '../../lib/api/account.js';
import { extraAccessKeys, hasExtraAccess } from '../../lib/ui/access.js';
import LockedNotice from '../access/LockedNotice.js';
import { BACKDATE_MESSAGES, BACKDATE_REASON_MAX, EMPTY_PAST, backdateErrors, isAmbiguousWrite, manilaDateOf, pastStandardMessage, resolvePastAccessState, roleAllowsPast, withBackdate } from '../../lib/ui/backdate.js';
import { COMPLIANCE_LABELS, complianceState, describeElapsed, describeVariance } from '../../lib/ui/complete-transaction.js';
import StatusBadge from '../ui/StatusBadge.js';
import Checkbox from '../ui/Checkbox.js';
import CharCounter from '../forms/CharCounter.js';
import RegistryPicker from './RegistryPicker.js';
import { getQueueBoard } from '../../lib/api/queue.js';
import { queueWaitText, ticketPickerOptions } from '../../lib/ui/queue.js';
import { formatDate, formatDateTime } from '../../lib/ui/date-format.js';
import { officeName } from '../../lib/ui/names.js';
import {
  EMAIL_CHOICES,
  EMAIL_MAX,
  EMPTY_REGISTRY,
  REGISTRY_STATUS_LABELS,
  allowedClientTypeOptions,
  registryBody,
  registryErrors,
  registryReasonLabel,
  usesRegistry,
  EMPTY_START_FORM,
  REFERENCE_MAX,
  allConfirmed,
  buildStartBody,
  clientTypeLabel,
  conflictTransaction,
  formatStandardDuration,
  requirementItems,
  standardLoadResult,
  startErrorResult,
  startErrors,
  statusLabel,
  addedMessage,
} from '../../lib/ui/start-transaction.js';

// The element to focus for each field error, so a keyboard or screen-reader user lands on the first problem.
const FIELD_ID = { queue_ticket: 'start-queue-ticket', started_at: 'start-past-start', ended_at: 'start-past-end', backdate_reason: 'start-past-reason', service: 'start-service', client_type: 'start-client-type', registry: 'start-registry', registry_miss_reason: 'start-registry-reason', registry_miss_note: 'start-registry-note', client_reference: 'start-reference', client_email_choice: 'start-email-has', client_email: 'start-email', counter: 'start-counter', requirements: 'start-requirements' };
const FIELD_ORDER = ['service', 'queue_ticket', 'standard', 'requirements', 'client_type', 'registry', 'registry_miss_reason', 'registry_miss_note', 'client_email_choice', 'client_email', 'client_reference', 'started_at', 'ended_at', 'backdate_reason', 'counter'];

// A titled block of the form: a card on the page, and in the modal a plain block with a thin divider (no card borders), like the
// other CCMS modal forms.
function Section({ title, children, id, flat = false }) {
  return (
    <section className={flat ? 'border-b border-slate-200 pb-5 last:border-b-0 last:pb-0' : 'card p-5'} aria-labelledby={id}>
      <h2 id={id} className={flat ? 'mb-2 text-base' : 'mb-3 text-lg'}>
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * The Add transaction form with everything it does (service search, standard in force, required documents, client, past
 * transaction, validation, submit). Shown on its own page, and inside the Transactions modal (embedded):
 *  - onCreated(transaction): embedded only. The modal closes and the list refreshes, instead of showing the result view here.
 *  - onCancel(): embedded only. The Cancel button in the footer (the modal asks before discarding what was entered).
 *  - onDirtyChange(boolean): true while there is something typed or chosen, so the modal can ask before it is dismissed.
 *  - onBusyChange(boolean): true while the transaction is being sent, so the modal is not closed under the request.
 */
const START_FAILED = 'Unable to add transaction';

export default function StartTransactionForm({ user, embedded = false, onCreated, onCancel, onDirtyChange, onBusyChange }) {
  const isSuperAdmin = user.role === ROLES.SUPER_ADMIN;
  const router = useRouter();
  const [services, setServices] = useState({ loading: true, items: [], error: null });
  const [settings, setSettings] = useState({ loaded: false, countersEnabled: false, error: null });
  const [form, setForm] = useState({ ...EMPTY_START_FORM });
  const [registry, setRegistry] = useState({ ...EMPTY_REGISTRY }); // CC044: cleared whenever the service or client type changes
  const [standard, setStandard] = useState({ state: 'idle', data: null, kind: null, message: null }); // idle | loading | ready | blocked
  const [documents, setDocuments] = useState({ state: 'idle', items: [], message: null }); // idle | loading | ready | failed
  const [checks, setChecks] = useState({});
  const [counters, setCounters] = useState({ state: 'idle', items: [], message: null }); // idle | loading | ready | failed
  // CC040: today's tickets of the chosen service's office (optional; a failure never blocks a Start without a ticket).
  const [tickets, setTickets] = useState({ state: 'idle', officeId: null, options: [] }); // idle | loading | ready | failed
  const [ticketRequestedServices, setTicketRequestedServices] = useState([]);
  const latestTickets = useRef(0);
  const prefilledRef = useRef(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [banner, setBanner] = useState(null); // { kind, message, conflict }
  const [submitting, setSubmitting] = useState(false);
  const [outsideDraft, setOutsideDraft] = useState(null);
  const [result, setResult] = useState(null);
  const [past, setPast] = useState({ ...EMPTY_PAST }); // "Record past transaction": what the person typed (Manila time)
  const [pastRequested, setPastRequested] = useState(false); // true only after the person clicks #start-past in this open form
  const pastRequestedRef = useRef(false);
  const latestPastContextRef = useRef({ serviceId: '', startedAt: '', role: user.role });
  useEffect(() => {
    latestPastContextRef.current = { serviceId: form.service_id, startedAt: past.started_at, role: user.role };
  });
  const [pastStandard, setPastStandard] = useState({ state: 'idle', data: null, message: null }); // the standard of the day of the typed start
  const [lock, setLock] = useState(null); // after an unclear past write: null | { checked, state, records }
  const latestPastStandard = useRef(0);
  const submittingRef = useRef(false); // set synchronously, so a double click cannot send two requests
  const latestService = useRef(0); // an answer for a service that is no longer chosen is ignored

  // The service list and the settings (are counters in use?) load once.
  useEffect(() => {
    let cancelled = false;
    listSelectableServices()
      .then((items) => !cancelled && setServices({ loading: false, items, error: null }))
      .catch((err) => !cancelled && setServices({ loading: false, items: [], error: err.status === 403 ? 'You do not have permission to see the services.' : 'The services could not be loaded. Reload the page to try again.' }));
    getSettings()
      .then((data) => !cancelled && setSettings({ loaded: true, countersEnabled: data.counters_enabled === true, error: null }))
      .catch(() => !cancelled && setSettings({ loaded: false, countersEnabled: false, error: 'The counter setting could not be loaded, so a transaction cannot be started yet. Reload the page to try again.' }));
    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin]);

  const selected = useMemo(() => services.items.find((s) => s.service_id === form.service_id) ?? null, [services.items, form.service_id]);
  // The picker shows the service name with its office underneath; typing matches the name, code or office (name or code).
  const serviceOptions = useMemo(
    () => services.items.map((service) => recordOption(service, service.service_id, service.service_name, {
      secondary: officeName(service),
      search: `${service.service_name} ${service.service_code ?? ''} ${service.office_name ?? ''} ${service.office_code ?? ''}`,
    })),
    [services.items],
  );
  const items = useMemo(() => requirementItems(documents.items), [documents.items]);
  // Office-scoped STAFF_BACKDATE switch (in /me what_i_can_do) or a granted RECORD_PAST_TRANSACTIONS extra-access permission opens Late entry for Office Staff; Super Admin and Office Head are always allowed.
  const [me, setMe] = useState(null);
  useEffect(() => {
    let alive = true;
    getCachedMe().then((data) => {
      if (!alive) return;
      const resolved = data ?? {};
      setMe(resolved);
      if (pastRequestedRef.current) {
        const ctx = latestPastContextRef.current;
        const allowed = roleAllowsPast(resolved, ctx.role) || hasExtraAccess(extraAccessKeys(resolved), 'RECORD_PAST_TRANSACTIONS');
        if (allowed) {
          setPast((p) => (p.enabled ? p : { ...p, enabled: true }));
          loadPastStandard(ctx.serviceId, ctx.startedAt);
        }
      }
    });
    return () => { alive = false; };
  }, []);
  const grantKeys = me === null ? null : extraAccessKeys(me);
  const hasPastGrant = hasExtraAccess(grantKeys, 'RECORD_PAST_TRANSACTIONS');
  const pastAllowed = roleAllowsPast(me, user.role) || hasPastGrant;
  const pastAccess = resolvePastAccessState({ role: user.role, me, pastRequested });
  useEffect(() => {
    if (!pastAllowed && past.enabled) togglePast(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pastAllowed]);
  const countersEnabled = settings.countersEnabled;

  // Loads what depends on the chosen service: its standard in force today, its documents and (if used) its office's counters.
  async function loadForService(serviceId, officeId) {
    const request = ++latestService.current;
    const current = () => request === latestService.current;
    setStandard({ state: 'loading', data: null, kind: null, message: null });
    setDocuments({ state: 'loading', items: [], message: null });
    setCounters({ state: countersEnabled ? 'loading' : 'idle', items: [], message: null });
    const [standardResult, detailResult, counterResult] = await Promise.allSettled([
      getServiceStandard(serviceId),
      getServiceDetail(serviceId),
      countersEnabled ? listCounters(officeId) : Promise.resolve(null),
    ]);
    if (!current()) return;
    if (standardResult.status === 'fulfilled') setStandard({ state: 'ready', data: standardResult.value, kind: null, message: null });
    else {
      const { kind, message } = standardLoadResult(standardResult.reason);
      setStandard({ state: 'blocked', data: null, kind, message });
    }
    if (detailResult.status === 'fulfilled') setDocuments({ state: 'ready', items: detailResult.value.documents ?? [], message: null });
    else setDocuments({ state: 'failed', items: [], message: 'The required documents could not be loaded, so a transaction cannot be started. Please try again.' });
    if (countersEnabled) {
      if (counterResult.status === 'fulfilled') setCounters({ state: 'ready', items: (counterResult.value?.items ?? []), message: null });
      else setCounters({ state: 'failed', items: [], message: 'The counters could not be loaded. Please try again.' });
    }
  }

  // CC040: the ticket picker lists the office's called tickets first, then the waiting line. Scoped to one office.
  async function loadTickets(officeId) {
    const request = ++latestTickets.current;
    if (!officeId) {
      setTickets({ state: 'idle', officeId: null, options: [] });
      return;
    }
    setTickets((t) => ({ state: 'loading', officeId, options: t.officeId === officeId ? t.options : [] }));
    try {
      const board = await getQueueBoard(officeId);
      if (request === latestTickets.current) setTickets({ state: 'ready', officeId, options: ticketPickerOptions(board) });
    } catch {
      if (request === latestTickets.current) setTickets({ state: 'failed', officeId, options: [] });
    }
  }

  function chooseService(serviceId) {
    setBanner(null);
    setFieldErrors({});
    setChecks({});
    const service = services.items.find((s) => s.service_id === serviceId);
    const sameOffice = Boolean(service) && service.office_id === tickets.officeId;
    // CC047/CC044: a new service may allow other client types, so the client type and the registry choice start over.
    // CC040: a chosen ticket stays only while the office is the same.
    setForm((f) => ({ ...f, service_id: serviceId, counter_id: '', client_type: '' }));
    setRegistry({ ...EMPTY_REGISTRY });
    if (!sameOffice) setForm((f) => ({ ...f, queue_ticket_id: '' }));
    loadTickets(service?.office_id ?? null);
    if (!service) {
      latestService.current += 1;
      setStandard({ state: 'idle', data: null, kind: null, message: null });
      setDocuments({ state: 'idle', items: [], message: null });
      setCounters({ state: 'idle', items: [], message: null });
      return;
    }
    loadForService(serviceId, service.office_id);
    if (past.enabled) loadPastStandard(serviceId, past.started_at);
  }

  const prefillActionsRef = useRef({ loadForService, loadTickets });
  useEffect(() => {
    prefillActionsRef.current = { loadForService, loadTickets };
  });

  // Preselect queue_ticket_id and its persisted service_id when navigated from Queue Management's Add transaction link.
  useEffect(() => {
    if (embedded || prefilledRef.current || services.loading || (!settings.loaded && !settings.error)) return undefined;
    if (typeof window === 'undefined') return undefined;
    const params = new URLSearchParams(window.location.search);
    const ticketIdParam = (params.get('queue_ticket_id') ?? '').trim();
    const serviceIdParam = (params.get('service_id') ?? '').trim();
    const officeIdParam = (params.get('office_id') ?? '').trim();
    if (!ticketIdParam && !serviceIdParam) return undefined;

    prefilledRef.current = true;
    let alive = true;
    const pickSelectable = (id, expectedOffice = null) =>
      services.items.find(
        (s) => s.service_id === id && isSelectable(s) && (!expectedOffice || s.office_id === expectedOffice),
      ) ?? null;

    const initialService = serviceIdParam ? pickSelectable(serviceIdParam, officeIdParam || null) ?? pickSelectable(serviceIdParam, null) : null;
    const boardOfficeId = officeIdParam || initialService?.office_id || user.officeId || '';
    const boardPromise = ticketIdParam && boardOfficeId
      ? getQueueBoard(boardOfficeId).catch(() => null)
      : Promise.resolve(null);

    boardPromise.then((boardData) => {
      if (!alive) return;
      const allTickets = [...(boardData?.called ?? []), ...(boardData?.waiting ?? [])];
      const matchedTicket = ticketIdParam ? allTickets.find((t) => t.ticket_id === ticketIdParam) ?? null : null;
      const persistedServices = Array.isArray(matchedTicket?.services) ? matchedTicket.services : [];
      const fallbackServiceId = persistedServices[0]?.service_id ?? '';
      const targetService = pickSelectable(serviceIdParam || fallbackServiceId, boardData?.office_id || null)
        ?? (serviceIdParam ? pickSelectable(serviceIdParam, null) : null)
        ?? (fallbackServiceId ? pickSelectable(fallbackServiceId, null) : null);
      const effectiveOfficeId = targetService?.office_id ?? boardData?.office_id ?? (officeIdParam || null);

      setTicketRequestedServices(persistedServices);
      if (boardData && effectiveOfficeId) {
        latestTickets.current += 1;
        setTickets({ state: 'ready', officeId: effectiveOfficeId, options: ticketPickerOptions(boardData) });
      } else if (effectiveOfficeId) {
        prefillActionsRef.current.loadTickets(effectiveOfficeId);
      }

      setForm((f) => ({
        ...f,
        ...(targetService ? { service_id: targetService.service_id } : {}),
        ...(ticketIdParam ? { queue_ticket_id: matchedTicket ? matchedTicket.ticket_id : ticketIdParam } : {}),
      }));
      if (targetService) {
        prefillActionsRef.current.loadForService(targetService.service_id, targetService.office_id);
      }
    });

    return () => { alive = false; };
  }, [embedded, services.loading, services.items, settings.loaded, settings.error, user.officeId]);

  const set = (name) => (e) => {
    setForm((f) => ({ ...f, [name]: e.target.value }));
    setFieldErrors((errors) => ({ ...errors, [name]: undefined }));
  };

  // CC044: a new client type means a new registry choice (Student and Alumni search different lists).
  function chooseClientType(e) {
    setForm((f) => ({ ...f, client_type: e.target.value }));
    setRegistry({ ...EMPTY_REGISTRY });
    setFieldErrors((errors) => ({ ...errors, client_type: undefined, registry: undefined, registry_miss_reason: undefined, registry_miss_note: undefined }));
  }

  // DEF-12: "no email" drops any typed address, so a hidden address can never be sent with it or carried to another client.
  function chooseEmail(choice) {
    setForm((f) => ({ ...f, client_email_choice: choice, client_email: choice === EMAIL_CHOICES.NONE ? '' : f.client_email }));
    setFieldErrors((errors) => ({ ...errors, client_email_choice: undefined, client_email: undefined }));
  }

  function changeRegistry(next) {
    setRegistry(next);
    setFieldErrors((errors) => ({ ...errors, registry: undefined, registry_miss_reason: undefined, registry_miss_note: undefined }));
  }

  // The standard of the day of the typed start, from Core (the date is exactly what the person typed; nothing is worked out here).
  async function loadPastStandard(serviceId, startedAt) {
    const request = ++latestPastStandard.current;
    const date = manilaDateOf(startedAt);
    if (!serviceId || !date) {
      setPastStandard({ state: 'idle', data: null, message: null });
      return;
    }
    setPastStandard({ state: 'loading', data: null, message: null });
    try {
      const data = await getServiceStandardAsOf(serviceId, date);
      if (request === latestPastStandard.current) setPastStandard({ state: 'ready', data, message: null });
    } catch (err) {
      if (request !== latestPastStandard.current) return;
      const { message } = standardLoadResult(err);
      setPastStandard({ state: 'blocked', data: null, message: err?.status === 404 && err.code === 'STANDARD_NOT_FOUND' ? `No standard was in force for this service on ${formatDate(date)}.` : message });
    }
  }

  function setPastField(name, value) {
    setPast((p) => ({ ...p, [name]: value }));
    setFieldErrors((errors) => ({ ...errors, [name]: undefined }));
    if (name === 'started_at') loadPastStandard(form.service_id, value);
  }

  function togglePast(enabled) {
    setBanner(null);
    setFieldErrors({});
    if (!enabled) {
      pastRequestedRef.current = false;
      setPastRequested(false);
      setPast({ ...EMPTY_PAST });
      latestPastStandard.current += 1;
      setPastStandard({ state: 'idle', data: null, message: null });
      setLock(null);
      return;
    }
    pastRequestedRef.current = true;
    setPastRequested(true);
    if (pastAccess.loading) return;
    if (!pastAllowed) {
      setPast({ ...EMPTY_PAST });
      latestPastStandard.current += 1;
      setPastStandard({ state: 'idle', data: null, message: null });
      setLock(null);
      return;
    }
    setPast({ ...past, enabled: true });
    loadPastStandard(form.service_id, past.started_at);
  }

  function validatePastField(name) {
    const found = backdateErrors(past, Date.now())[name];
    setFieldErrors((errors) => ({ ...errors, [name]: found }));
  }

  // After an unclear write: look at what is saved for this service on that day before anything can be sent again.
  async function checkSavedRecords() {
    const date = manilaDateOf(past.started_at);
    if (!date || !form.service_id) return;
    setLock((l) => ({ ...l, state: 'loading' }));
    try {
      const data = await listRecordsOnDate({ serviceId: form.service_id, date });
      setLock({ checked: true, state: 'done', records: data.items ?? [] });
    } catch {
      setLock({ checked: false, state: 'failed', records: [] });
    }
  }

  // What the modal needs to know: is there anything to lose, and is a request running.
  const dirty = Boolean(form.service_id || form.queue_ticket_id || form.client_type || form.client_reference || form.client_email_choice || form.client_email || form.counter_id || past.enabled || Object.keys(checks).length || registry.choice !== 'none');
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    onBusyChange?.(submitting);
  }, [submitting, onBusyChange]);

  const documentsReady = documents.state === 'ready';
  // In past mode "idle" means no valid start date has been typed yet: Start stays available so that its message can say so.
  const standardOk = past.enabled ? pastStandard.state === 'ready' || pastStandard.state === 'idle' : standard.state === 'ready';
  const locked = Boolean(lock) && !lock.checked;
  const ready = Boolean(form.service_id) && standardOk && documentsReady && allConfirmed(items, checks) && !locked;

  function focusFirst(errors) {
    const first = FIELD_ORDER.find((key) => errors[key]);
    const target = first && document.getElementById(FIELD_ID[first] ?? 'start-service');
    if (target) target.focus();
  }

  async function explainConflict(kind) {
    try {
      const open = await listOpenTransactions({ counterId: kind === 'counter_busy' ? form.counter_id : undefined });
      return conflictTransaction(kind, open, user.id);
    } catch {
      return null; // the message alone is still true
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (submittingRef.current || locked || outsideDraft) return;
    setBanner(null);
    const errors = { ...startErrors({ form, standard: past.enabled ? pastStandard.data : standard.data, items, checks, countersEnabled, registry }), ...registryErrors(form.client_type, registry), ...backdateErrors(past, Date.now()) };
    if (past.enabled && errors.started_at) delete errors.standard; // the missing start is the real reason; say that one
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      focusFirst(errors);
      showInvalidForm({ title: START_FAILED, focus: () => focusFirst(errors) });
      return;
    }
    const body = withBackdate({ ...buildStartBody({ form, countersEnabled }), ...registryBody(form.client_type, registry) }, past);
    // DEF-08 Tier 1: ask first. The body is fixed now; the confirm runs once, and sendStart keeps its own in-flight guard.
    // A past transaction is never checked against working time (the server skips it too), so it goes straight to its confirm.
    if (past.enabled) {
      notify.confirm({ ...CONFIRM.addTransaction(true), onConfirm: () => sendStart(body) });
      return;
    }
    // Outside working hours is one dialog ("Add anyway"), not "Add transaction?" and then a second warning. Core answers
    // for the office now; if it cannot, the plain confirm is shown and the server's 409 still brings up the warning.
    // Only the ref guards the short check: disabling the button would drop its focus, and the confirm returns focus there.
    submittingRef.current = true;
    let hours = null;
    try {
      const officeId = selected?.office_id ?? standard.data?.office_id ?? null;
      hours = officeId ? await checkWorkingNow(officeId) : null;
    } catch {
      hours = null;
    } finally {
      submittingRef.current = false;
    }
    if (hours && !hours.inside) {
      notify.confirm({ ...CONFIRM.addOutsideHours(hours.reason), onConfirm: () => sendStart({ ...body, confirmOutsideHours: true }) });
      return;
    }
    notify.confirm({ ...CONFIRM.addTransaction(false), onConfirm: () => sendStart(body) });
  }

  async function sendStart(body) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const transaction = await postTransaction(body);
      setOutsideDraft(null);
      setLock(null);
      // Said once, here, only after the server created it; the modal then closes (embedded) or shows the result (page).
      started(transaction);
    } catch (err) {
      if (err?.status === 409 && err.code === 'OUTSIDE_WORKING_TIME' && body.confirmOutsideHours !== true) {
        // UAT-03: keep the server's reason (why today/now is outside working time) alongside the draft body, so
        // the dialog can say why instead of only the old fixed sentence.
        setOutsideDraft({ body, reason: err.details?.reason ?? null });
        return;
      }
      setOutsideDraft(null);
      const { kind, fieldErrors: fields, message: baseMessage } = startErrorResult(err);
      // CC044: the picked record expired or left the registry since the search: ask for the reason, keep everything else.
      if (kind === 'registry_reason') setRegistry((r) => ({ ...r, serverNeedsReason: true }));
      const message = past.enabled && kind === 'standard' ? pastStandardMessage(err) ?? baseMessage : baseMessage;
      if (past.enabled && isAmbiguousWrite(err)) setLock({ checked: false, state: 'idle', records: [] });
      setFieldErrors(fields);
      const conflict = kind === 'open' || kind === 'counter_busy' ? await explainConflict(kind) : null;
      // One result dialog says it failed. The banner stays only where it adds guidance the dialog cannot: the open transaction
      // that is in the way. A back-dated write whose outcome is unknown keeps its "Check before trying again" panel (lock).
      setBanner(message && conflict ? { kind, message, conflict } : null);
      if (Object.keys(fields).length) focusFirst(fields);
      showActionFailure({
        title: START_FAILED,
        err: Object.keys(fields).length ? { ...err, message: err?.message, details: fields } : err,
        message,
        focus: () => focusFirst(Object.keys(fields).length ? fields : { service_id: true }),
        // An open-transaction lookup cannot prove absence: the transaction may already have completed.
        // For an uncertain response, require a manual check before another submission.
        retry: () => sendStart(body),
      });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  // DEF-03: one verb, "Add". That monitoring starts is said here, in the message, not on a button.
  function started(transaction) {
    showActionSuccess({
      ...addedMessage(transaction),
      ...(transaction?.transaction_id ? {
        actionLabel: 'Print acknowledgement slip',
        onAction: () => router.push(`/transactions/${transaction.transaction_id}/acknowledgement`),
      } : {}),
    });
    if (embedded && onCreated) onCreated(transaction);
    else setResult(transaction);
  }

  function confirmOutsideHours() {
    if (!outsideDraft) return;
    return sendStart({ ...outsideDraft.body, confirmOutsideHours: true });
  }

  function startAnother() {
    latestService.current += 1;
    setResult(null);
    setForm({ ...EMPTY_START_FORM });
    setRegistry({ ...EMPTY_REGISTRY });
    setChecks({});
    setFieldErrors({});
    setBanner(null);
    setStandard({ state: 'idle', data: null, kind: null, message: null });
    setDocuments({ state: 'idle', items: [], message: null });
    setCounters({ state: 'idle', items: [], message: null });
    latestTickets.current += 1;
    setTickets({ state: 'idle', officeId: null, options: [] });
    setTicketRequestedServices([]);
    pastRequestedRef.current = false;
    setPastRequested(false);
    setPast({ ...EMPTY_PAST });
    setPastStandard({ state: 'idle', data: null, message: null });
    setLock(null);
  }

  // ---- The transaction that was just started, exactly as the server returned it ----
  if (result) {
    return (
      <div className="space-y-4">
        <StatusBanner variant="success" message={result.is_backdated === true ? (result.ended_at ? 'The past transaction has been recorded.' : 'The past transaction has been recorded. The time count has started.') : 'Transaction added. The time count has started.'} />
        <section className="card p-6" aria-labelledby="started-heading">
          <h2 id="started-heading" className="text-lg">Tracking number</h2>
          <p className="mt-1 font-code text-2xl font-semibold text-slate-900" data-testid="tracking-no">{result.tracking_no}</p>
          <p className="mt-1 text-sm text-slate-600">
            Status: <span className="font-semibold text-slate-900" data-testid="status">{statusLabel(result.status)}</span>
          </p>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Service</dt>
              <dd className="text-sm text-slate-800">{result.service_name}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Office</dt>
              <dd className="text-sm text-slate-800">{officeName(result)}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Standard saved with it</dt>
              <dd className="text-sm text-slate-800">{formatStandardDuration({ duration_days: result.standard_duration_days, duration_hours: result.standard_duration_hours, duration_minutes: result.standard_duration_minutes })}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Started</dt>
              <dd className="text-sm text-slate-800">{formatDateTime(result.started_at) || '-'} (Philippine time)</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Client type</dt>
              <dd className="text-sm text-slate-800">{clientTypeLabel(result.client_type)}</dd>
            </div>
            {result.ended_at ? (
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Ended</dt>
                <dd className="text-sm text-slate-800" data-testid="ended-at">{formatDateTime(result.ended_at) || '-'} (Philippine time)</dd>
              </div>
            ) : null}
            {result.is_backdated === true ? (
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Late entry</dt>
                <dd className="text-sm text-slate-800" data-testid="backdated">Yes{result.backdate_reason ? <span className="block whitespace-pre-line text-xs text-slate-600" data-testid="backdate-reason">{result.backdate_reason}</span> : null}</dd>
              </div>
            ) : null}
            {result.registry_status && result.registry_status !== 'NONE' ? (
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Registry</dt>
                <dd className="text-sm text-slate-800" data-testid="registry-status">
                  {REGISTRY_STATUS_LABELS[result.registry_status] ?? result.registry_status}
                  {result.registry_miss_reason ? <span className="block text-xs text-slate-600">{registryReasonLabel(result.registry_miss_reason)}</span> : null}
                </dd>
              </div>
            ) : null}
            {result.started_outside_hours === true ? (
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Started outside working hours</dt>
                <dd className="text-sm text-slate-800">Yes</dd>
              </div>
            ) : null}
            {result.queue_ticket_no ? (
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Queue ticket</dt>
                <dd className="text-sm text-slate-800" data-testid="queue-ticket">{result.queue_ticket_no} Â· waited {queueWaitText(result.queue_wait_minutes)}</dd>
              </div>
            ) : null}
            {result.counter_label ? (
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Counter</dt>
                <dd className="text-sm text-slate-800">{result.counter_label}</dd>
              </div>
            ) : null}
          </dl>
          {complianceState(result) !== 'none' ? (
            <div className="mt-5 border-t border-line pt-4" data-testid="compliance">
              <h3 className="text-sm font-semibold text-slate-700">Compliance</h3>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <StatusBadge variant={complianceState(result)}><span data-testid="compliance-label">{COMPLIANCE_LABELS[complianceState(result)]}</span></StatusBadge>
                {describeElapsed(result.elapsed_working_minutes) ? <span className="text-sm text-slate-700" data-testid="elapsed">{describeElapsed(result.elapsed_working_minutes)} of working time</span> : null}
                {describeVariance(result.variance_minutes) ? <span className="text-sm text-slate-700" data-testid="variance">{describeVariance(result.variance_minutes)}</span> : null}
              </div>
              {complianceState(result) === 'pending' ? <p className="mt-2 text-sm text-slate-600">The result has not been computed yet. Open the transaction later to see it.</p> : null}
            </div>
          ) : null}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary" onClick={startAnother}>
              Add another transaction
            </button>
            {result.transaction_id ? (
              <Link href={`/transactions/${result.transaction_id}/acknowledgement`} className="btn-secondary" data-testid="acknowledgement-link">
                Print acknowledgement
              </Link>
            ) : null}
            {result.transaction_id ? (
              <Link href={`/transactions/${result.transaction_id}`} className="btn-secondary">
                View transaction
              </Link>
            ) : null}
          </div>
        </section>
      </div>
    );
  }

  const std = standard.data;
  // CC047: only the client types the service allows (Core's answer for the start date, else the catalogue row).
  const clientTypeOptions = allowedClientTypeOptions(past.enabled ? pastStandard.data ?? std : std, selected);
  return (
    <form className={embedded ? 'flex min-h-0 flex-1 flex-col' : 'space-y-4'} noValidate onSubmit={submit} aria-label="Add transaction">
      {/* In the modal this is the only part that scrolls; the actions below stay put in their own footer. */}
      <div className={embedded ? 'min-h-0 flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-6 pb-6 pt-5' : 'space-y-4'}>
      <RequiredLegend />
      {services.error ? <StatusBanner variant="error" message={services.error} /> : null}
      {settings.error ? <StatusBanner variant="error" message={settings.error} /> : null}
      {banner ? (
        <StatusBanner variant="error" onDismiss={() => setBanner(null)} dismissAriaLabel="Dismiss error">
          <span className="block font-semibold" data-testid="start-error">{banner.message}</span>
          {banner.conflict ? (
            <span className="mt-1 block" data-testid="conflict">
              Open transaction: <span className="font-code font-semibold">{banner.conflict.tracking_no}</span> ({statusLabel(banner.conflict.status)})
            </span>
          ) : null}
        </StatusBanner>
      ) : null}

      <Section flat={embedded} title="Service" id="service-heading">
        <div className="max-w-2xl min-w-0">
          <label className="label" htmlFor="start-service">Service<RequiredMark /></label>
          <SearchableSelect
            id="start-service"
            options={serviceOptions}
            value={form.service_id}
            onChange={chooseService}
            disabled={services.loading || services.items.length === 0}
            invalid={Boolean(fieldErrors.service)}
            describedBy={fieldErrors.service ? 'start-service-error' : undefined}
            required
            placeholder="Search by service name, code or office"
            loadingText={services.loading ? 'Loading services…' : undefined}
            emptyText="No active services"
            noMatchText="No service matches what you typed."
            clearLabel="Clear the chosen service"
          />
          <FieldError id="start-service-error">{fieldErrors.service}</FieldError>
          {ticketRequestedServices.length > 1 ? (
            <div className="mt-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3" data-testid="linked-ticket-services">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#55637A]">
                Requested on linked ticket ({ticketRequestedServices.length})
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {ticketRequestedServices.map((svc) => {
                  const active = form.service_id === svc.service_id;
                  return (
                    <button
                      key={svc.service_id}
                      type="button"
                      onClick={() => chooseService(svc.service_id)}
                      className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? 'border-[#800000] bg-[#FDF2F2] text-[#800000]'
                          : 'border-[#E2E8F0] bg-white text-[#202938] hover:border-[#800000]'
                      }`}
                    >
                      {svc.service_name}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </Section>

      {form.service_id ? (
        <Section flat={embedded} title="Queue ticket (optional)" id="queue-heading">
          <div className="max-w-md">
            <label className="label" htmlFor="start-queue-ticket">Ticket of the client being served</label>
            <div className="flex gap-2">
              <select id="start-queue-ticket" className="input select-chevron" value={form.queue_ticket_id} onChange={(e) => { setForm((f) => ({ ...f, queue_ticket_id: e.target.value })); setFieldErrors((errors) => ({ ...errors, queue_ticket: undefined })); }} disabled={tickets.state === 'loading' && tickets.options.length === 0}
                aria-invalid={fieldErrors.queue_ticket ? true : undefined} aria-describedby={fieldErrors.queue_ticket ? 'start-queue-ticket-error' : 'start-queue-ticket-hint'}>
                <option value="">{tickets.state === 'loading' && tickets.options.length === 0 ? 'Loading tickets…' : 'No ticket'}</option>
                {tickets.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <button type="button" className="btn-secondary" onClick={() => loadTickets(selected?.office_id ?? null)} disabled={tickets.state === 'loading'}>Refresh</button>
            </div>
            <p id="start-queue-ticket-hint" className="mt-1 text-xs text-slate-500">
              {tickets.state === 'failed' ? 'The queue could not be loaded. You can still add the transaction without a ticket.' : 'Today’s called and waiting tickets of this office. The waiting time from the ticket to when the transaction is added is recorded; it never affects compliance.'}
            </p>
            <FieldError id="start-queue-ticket-error">{fieldErrors.queue_ticket}</FieldError>
          </div>
        </Section>
      ) : null}

      {/* Shown only after a service is chosen; no empty card or "choose a service" text before that. */}
      {form.service_id ? (
        <Section flat={embedded} title={past.enabled ? 'Standard in force on the day of the start' : 'Standard in force today'} id="standard-heading">
          {past.enabled ? (
            <div aria-live="polite">
              {pastStandard.state === 'idle' ? <p className="text-sm text-slate-500">Enter the start date to see the standard in force that day.</p> : null}
              {pastStandard.state === 'loading' ? <p className="text-sm text-slate-500">Loading the standard…</p> : null}
              {pastStandard.state === 'blocked' ? <StatusBanner variant="error" message={pastStandard.message} /> : null}
              {pastStandard.state === 'ready' && pastStandard.data ? (
                <dl className={`grid gap-4 ${embedded ? 'sm:grid-cols-2' : 'md:grid-cols-3'}`}>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Standard time</dt>
                    <dd className="text-sm font-semibold text-slate-900" data-testid="past-standard-duration">{formatStandardDuration(pastStandard.data)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Classification</dt>
                    <dd className="mt-1"><StatusBadge variant={pastStandard.data.classification}>{classificationLabel(pastStandard.data.classification)}</StatusBadge></dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Office</dt>
                    <dd className="text-sm text-slate-800">{officeName(pastStandard.data)}</dd>
                  </div>
                </dl>
              ) : null}
              <FieldError id="start-standard-error">{fieldErrors.standard}</FieldError>
            </div>
          ) : (
          <>
          <div aria-live="polite">
              {standard.state === 'loading' ? <p className="text-sm text-slate-500">Loading the standard…</p> : null}
            {standard.state === 'blocked' ? (
              <div className="space-y-3">
                <StatusBanner variant="error" message={standard.message} />
                {standard.kind === 'unavailable' ? (
                  <button type="button" className="btn-secondary" onClick={() => loadForService(form.service_id, selected?.office_id)}>
                    Try again
                  </button>
                ) : null}
              </div>
            ) : null}
            {standard.state === 'ready' && std ? (
              <dl className={`grid gap-4 ${embedded ? 'sm:grid-cols-2' : 'md:grid-cols-3'}`}>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Standard time</dt>
                  <dd className="text-sm font-semibold text-slate-900" data-testid="standard-duration">{formatStandardDuration(std)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Classification</dt>
                  <dd className="mt-1"><StatusBadge variant={std.classification}>{classificationLabel(std.classification)}</StatusBadge></dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Office</dt>
                  <dd className="text-sm text-slate-800">{officeName(std)}</dd>
                </div>
              </dl>
            ) : null}
          </div>
          {standard.state === 'ready' ? <p className="mt-3 text-xs text-slate-500">This standard is saved with the transaction when you add it, so later changes to the Charter do not change it.</p> : null}
          <FieldError id="start-standard-error">{fieldErrors.standard}</FieldError>
          </>
          )}
        </Section>
      ) : null}

      {/* Shown only after a service is chosen; no empty card or "choose a service" text before that. */}
      {form.service_id ? (
        <Section flat={embedded} title="Required documents" id="documents-heading">
          <fieldset id="start-requirements" tabIndex={-1} aria-describedby={fieldErrors.requirements ? 'start-requirements-error' : undefined} className="focus:outline-none">
            <legend className="sr-only">Confirm each required document is present</legend>
              {documents.state === 'loading' ? <p className="text-sm text-slate-500">Loading the required documents…</p> : null}
            {documents.state === 'failed' ? (
              <div className="space-y-3">
                <StatusBanner variant="error" message={documents.message} />
                <button type="button" className="btn-secondary" onClick={() => loadForService(form.service_id, selected?.office_id)}>
                  Try again
                </button>
              </div>
            ) : null}
            {documentsReady ? (
              <ul className="space-y-2">
                {items.map((item) => (
                  <li key={item.id}>
                    <Checkbox
                      checked={checks[item.id] === true}
                      onChange={(e) => {
                        setChecks((c) => ({ ...c, [item.id]: e.target.checked }));
                        setFieldErrors((errors) => ({ ...errors, requirements: undefined }));
                      }}
                      label={item.label}
                      description={item.notes || undefined}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
          </fieldset>
          <FieldError id="start-requirements-error">{fieldErrors.requirements}</FieldError>
        </Section>
      ) : null}

      <Section flat={embedded} title="Client" id="client-heading">
        <div className="grid max-w-md gap-4">
          <div>
            <label className="label" htmlFor="start-client-type">Client type<RequiredMark /></label>
            <select id="start-client-type" className="input select-chevron" value={form.client_type} onChange={chooseClientType} required disabled={!form.service_id} aria-invalid={fieldErrors.client_type ? true : undefined} aria-describedby={fieldErrors.client_type ? 'start-client-type-error' : undefined}>
              <option value="">{form.service_id ? 'Select a client type' : 'Choose a service first'}</option>
              {clientTypeOptions.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
            {form.service_id && clientTypeOptions.length < 4 && clientTypeOptions.length > 0 ? <p className="mt-1 text-xs text-slate-500">This service is for {clientTypeOptions.map((t) => t.label).join(', ')} clients only.</p> : null}
            <FieldError id="start-client-type-error">{fieldErrors.client_type}</FieldError>
          </div>
          {usesRegistry(form.client_type) ? (
            <RegistryPicker key={`${form.service_id}|${form.client_type}`} clientType={form.client_type} value={registry} onChange={changeRegistry} errors={fieldErrors} disabled={submitting} />
          ) : null}
          {/* DEF-12: an explicit choice, never assumed. "No email" is a normal path: the client gets the printed slip. */}
          <fieldset id="start-email-choice" aria-describedby={fieldErrors.client_email_choice ? 'start-email-choice-error' : undefined}>
            <legend className="label">Client email<RequiredMark /></legend>
            <div className="flex flex-col gap-2 sm:flex-row">
              {[
                { value: EMAIL_CHOICES.HAS, id: 'start-email-has', label: 'Client has an email address' },
                { value: EMAIL_CHOICES.NONE, id: 'start-email-none', label: 'Client has no email address' },
              ].map((option) => {
                const checked = form.client_email_choice === option.value;
                return (
                  <label
                    key={option.value}
                    htmlFor={option.id}
                    className={`flex flex-1 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm ${checked ? 'border-maroon-800 bg-maroon-50 font-semibold text-maroon-900' : fieldErrors.client_email_choice ? 'border-red-600 text-slate-700' : 'border-slate-300 text-slate-700'}`}
                  >
                    <input
                      id={option.id}
                      type="radio"
                      name="start-email-choice"
                      className="accent-pup-maroon"
                      value={option.value}
                      checked={checked}
                      required
                      onChange={() => chooseEmail(option.value)}
                      disabled={submitting}
                      data-testid={option.id}
                    />
                    {option.label}
                  </label>
                );
              })}
            </div>
            <FieldError id="start-email-choice-error">{fieldErrors.client_email_choice}</FieldError>
          </fieldset>
          {form.client_email_choice === EMAIL_CHOICES.HAS ? (
            <div>
              <label className="label" htmlFor="start-email">Client email address<RequiredMark /></label>
              {registry.choice === 'match' && !registry.record?.is_expired ? <p id="start-email-hint" className="mb-1 text-xs text-slate-500">Leave it empty to use the email in the registry, if it has one.</p> : null}
              <input id="start-email" type="email" className="input" value={form.client_email} onChange={set('client_email')} maxLength={EMAIL_MAX} autoComplete="off" aria-required="true" aria-invalid={fieldErrors.client_email ? true : undefined} aria-describedby={fieldErrors.client_email ? 'start-email-error' : undefined} />
              <FieldError id="start-email-error">{fieldErrors.client_email}</FieldError>
            </div>
          ) : null}
          {form.client_email_choice === EMAIL_CHOICES.NONE ? (
            <p className="text-sm text-slate-700" data-testid="no-email-note">Give the client a printed acknowledgement slip.</p>
          ) : null}
          <div>
            <label className="label" htmlFor="start-reference">Client reference (optional)</label>
            <p className="mb-1 text-xs text-ink-muted">Student number or ID</p>
            <input id="start-reference" className="input" value={form.client_reference} onChange={set('client_reference')} maxLength={REFERENCE_MAX} autoComplete="off" aria-invalid={fieldErrors.client_reference ? true : undefined} aria-describedby={fieldErrors.client_reference ? 'start-reference-error' : undefined} />
            <FieldError id="start-reference-error">{fieldErrors.client_reference}</FieldError>
          </div>
        </div>
      </Section>

      <Section flat={embedded} title="Late entry" id="past-heading">
        <Checkbox
          id="start-past"
          checked={past.enabled}
          disabled={pastAccess.showLoading}
          onChange={(e) => togglePast(e.target.checked)}
          label="This was already done. I am recording it now."
          description="Enter the real start and end time. A reason is required, and this transaction will be marked as a late entry in the records. Times are Philippine time. The service standard that was in effect on the start date is used automatically."
        />
        {pastAccess.showLoading ? (
          <p className="mt-3 text-sm text-slate-500" role="status" data-testid="past-permission-loading">
            Checking your access…
          </p>
        ) : null}
        {pastAccess.showWarning ? (
          <LockedNotice
            className="mt-3"
            permissionKey="RECORD_PAST_TRANSACTIONS"
            role={user.role}
            message="Recording a transaction that already happened is not open for your office. You don’t have access to this yet."
          />
        ) : null}
        {past.enabled ? (
          <div className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="start-past-start">Started (Philippine time)</label>
                <input id="start-past-start" type="datetime-local" className="input" value={past.started_at} onChange={(e) => setPastField('started_at', e.target.value)} onBlur={() => validatePastField('started_at')} aria-invalid={fieldErrors.started_at ? true : undefined} aria-describedby={fieldErrors.started_at ? 'start-past-start-error' : undefined} />
                <FieldError id="start-past-start-error">{fieldErrors.started_at}</FieldError>
              </div>
              <div>
                <div className="pt-6">
                  <Checkbox id="start-manual-end" checked={past.manual_end} onChange={(e) => setPast((p) => ({ ...p, manual_end: e.target.checked, ended_at: e.target.checked ? p.ended_at : '' }))} label="Enter end time manually" />
                </div>
              </div>
            </div>
            {past.manual_end ? (
              <div className="sm:w-1/2">
                <label className="label" htmlFor="start-past-end">Ended (Philippine time)</label>
                <input id="start-past-end" type="datetime-local" className="input" value={past.ended_at} onChange={(e) => setPastField('ended_at', e.target.value)} onBlur={() => validatePastField('ended_at')} aria-invalid={fieldErrors.ended_at ? true : undefined} aria-describedby={fieldErrors.ended_at ? 'start-past-end-error' : undefined} />
                <FieldError id="start-past-end-error">{fieldErrors.ended_at}</FieldError>
                <p className="mt-1 text-xs text-slate-500">With an end time, the transaction is recorded as completed in one step and the system works out the result.</p>
              </div>
            ) : null}
            <div>
              <label className="label" htmlFor="start-past-reason">Reason for late entry</label>
              <textarea id="start-past-reason" className="input min-h-20" value={past.reason} maxLength={BACKDATE_REASON_MAX} onChange={(e) => setPastField('reason', e.target.value)} onBlur={() => validatePastField('backdate_reason')} aria-invalid={fieldErrors.backdate_reason ? true : undefined} aria-describedby={fieldErrors.backdate_reason ? 'start-past-reason-error start-past-reason-count' : 'start-past-reason-count'} />
              <CharCounter id="start-past-reason-count" value={past.reason} max={BACKDATE_REASON_MAX} />
              <FieldError id="start-past-reason-error">{fieldErrors.backdate_reason}</FieldError>
            </div>
          </div>
        ) : null}
      </Section>

      {lock ? (
        <section className="card border-amber-300 p-5" aria-labelledby="lock-heading" data-testid="unclear-write">
          <h2 id="lock-heading" className="mb-2 text-lg">Check before trying again</h2>
          <p className="text-sm text-slate-700">{BACKDATE_MESSAGES.ambiguous}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" className="btn-secondary" onClick={checkSavedRecords} disabled={lock.state === 'loading' || !manilaDateOf(past.started_at)}>
              {lock.state === 'loading' ? 'Checking…' : lock.checked ? 'Check again' : 'Check saved records'}
            </button>
            {lock.state === 'failed' ? <span className="text-sm text-red-700">{BACKDATE_MESSAGES.checkFailed}</span> : null}
          </div>
          {lock.checked ? (
            <div className="mt-3 text-sm text-slate-700" data-testid="saved-records">
              {lock.records.length === 0 ? <p>No record of this service starting on that day was found. You can submit again.</p> : (
                <>
                  <p>Records of this service that started on that day (if yours is here, do not submit again):</p>
                  <ul className="mt-2 space-y-1">
                    {lock.records.map((r) => (
                      <li key={r.transaction_id}>
                        <span className="font-code font-semibold">{r.tracking_no}</span> ({statusLabel(r.status)}, started {formatDateTime(r.started_at) || '-'}){r.is_backdated ? ', late entry' : ''}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      {countersEnabled ? (
        <Section flat={embedded} title="Counter" id="counter-heading">
          <div className="w-full sm:w-80">
            <label className="label" htmlFor="start-counter">Your counter<RequiredMark /></label>
            <select
              id="start-counter"
              className="input select-chevron"
              value={form.counter_id}
              onChange={set('counter_id')}
              disabled={counters.state !== 'ready' || !counters.items.some(isSelectable)}
              aria-invalid={fieldErrors.counter ? true : undefined}
              aria-describedby={fieldErrors.counter ? 'start-counter-error' : undefined}
            >
              <option value="">
                {counters.state === 'idle' ? 'Choose a service first' : counters.state === 'loading' ? 'Loading counters…' : !counters.items.some(isSelectable) ? 'No active counters' : 'Select your counter'}
              </option>
              {counters.items.map((counter) => (
                <RecordOption key={counter.counter_id} record={counter} value={counter.counter_id}>{counter.label}</RecordOption>
              ))}
            </select>
            <FieldError id="start-counter-error">{fieldErrors.counter}</FieldError>
            {counters.state === 'failed' ? <p className="mt-1 text-xs text-red-700">{counters.message}</p> : null}
            {counters.state === 'ready' && !counters.items.some(isSelectable) ? <p className="mt-1 text-xs text-slate-500">This office has no active counters. Ask a Super Admin to add one.</p> : null}
          </div>
        </Section>
      ) : null}

      </div>

      <div className={embedded ? 'flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white px-6 py-4' : 'flex flex-wrap items-center gap-3'}>
        {embedded && onCancel ? (
          <button type="button" className="btn-secondary order-2" onClick={onCancel} disabled={submitting}>
            Close
          </button>
        ) : null}
        <SubmitButton
          busy={submitting}
          disabled={!ready || !settings.loaded}
          label={past.enabled ? 'Record past transaction' : 'Add transaction'}
          busyLabel="Adding…"
          className={`btn-primary${embedded ? ' order-3' : ''}`}
        />
        {!ready ? (
          <span className={`text-sm text-ink-muted${embedded ? ' order-1 mr-auto' : ''}`}>
            {!form.service_id
              ? 'Choose a service above to begin.'
              : documents.state === 'loading' || standard.state === 'loading'
                ? 'Loading service details…'
                : !documentsReady
                  ? 'Required documents must load before starting.'
                  : !allConfirmed(items, checks)
                    ? 'Confirm every required document above to continue.'
                    : locked
                      ? 'Check saved records above before trying again.'
                      : 'Complete the required fields to continue.'}
          </span>
        ) : null}
      </div>
      <ConfirmDialog
        open={outsideDraft !== null}
        title="Add transaction outside working hours?"
        message={CONFIRM.addOutsideHours(outsideDraft?.reason).message}
        confirmLabel="Add anyway"
        busyLabel="Adding…"
        busy={submitting}
        onConfirm={confirmOutsideHours}
        onCancel={() => setOutsideDraft(null)}
      />
    </form>
  );
}
