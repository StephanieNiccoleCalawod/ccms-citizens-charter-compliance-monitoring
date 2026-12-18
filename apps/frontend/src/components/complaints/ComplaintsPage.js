'use client';

import { showActionFailure, showActionSuccess } from '../../lib/ui/action-result.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ROLES } from 'ccms-shared/roles';
import { apiFetch } from '../../lib/auth/session.js';
import { OFFICES_API } from '../../lib/api/catalogue.js';
import { acknowledgeComplaint, getComplaintForStaff, listComplaintsForStaff, resolveComplaint } from '../../lib/api/complaint-handling.js';
import { formatDateTime } from '../../lib/ui/date-format.js';
import { notify } from '../../lib/ui/notify.js';
import { compactReference } from '../../lib/ui/complaints.js';
import { COULD_NOT_EMAIL, NO_ADDRESS, REPLY_MAX, STATUS_FILTERS, STATUS_LABEL, canHandleComplaints, complaintActions, contactValue, deliveryView, dueText, failureMessage, replyError } from '../../lib/ui/complaint-handling.js';
import CharCounter from '../forms/CharCounter.js';
import ConfirmDialog from '../dialogs/ConfirmDialog.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import { FieldError, RequiredMark } from '../forms/Field.js';
import FilterBar from '../forms/FilterBar.js';
import Button from '../ui/Button.js';
import Checkbox from '../ui/Checkbox.js';
import DateTimeCell from '../ui/DateTimeCell.js';
import DataTable from '../ui/DataTable.js';
import StatusBadge from '../ui/StatusBadge.js';

// Complaints (CC034 / CC035). Super Admin and Office Head acknowledge and resolve (a written reply is required); the Executive and Office
// Staff read. A complaint that is past its due date and not resolved is shown in red.
const PAGE_SIZE = 20;
const NO_FILTERS = { officeId: '', status: '', overdue: false };
const Overdue = ({ show }) => (show ? <StatusBadge variant="overdue" className="ml-2" data-testid="complaint-overdue">Overdue</StatusBadge> : null);
const Status = ({ status }) => <StatusBadge variant={status}>{STATUS_LABEL[status] ?? status}</StatusBadge>;

function Detail({ complaint, role, onChanged }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [reply, setReply] = useState('');
  const [problem, setProblem] = useState('');
  const busyRef = useRef(false); // set synchronously, so a double click cannot send two requests
  const actions = complaintActions(complaint, role);
  const delivery = deliveryView(complaint.email_delivery);

  async function acknowledge() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy('ack'); setError('');
    try { onChanged(await acknowledgeComplaint(complaint.complaint_id)); notify.success('Complaint acknowledged.'); } catch (failure) { setError(failureMessage(failure)); } finally { busyRef.current = false; setBusy(''); }
  }
  async function resolve() {
    if (busyRef.current) return;
    const found = replyError(reply);
    setProblem(found);
    if (found) return;
    busyRef.current = true;
    setBusy('resolve'); setError('');
    try {
      onChanged(await resolveComplaint(complaint.complaint_id, reply.trim()));
      setConfirm(false); setReply('');
      showActionSuccess({ title: 'Reply sent', message: 'The complaint was resolved and the reply was sent.' });
    } catch (failure) {
      setConfirm(false);
      // The reply stays in the box. Resolving twice is refused by the server (already resolved), so Try again is safe.
      showActionFailure({ title: 'Unable to send reply', err: failure, message: failureMessage(failure), retry: resolve, repeatable: true });
    } finally { busyRef.current = false; setBusy(''); }
  }

  return (
    <div className="space-y-4">
      {actions.acknowledge ? <div className="flex justify-end"><Button disabled={Boolean(busy)} loading={busy === 'ack'} loadingLabel="Acknowledging…" onClick={acknowledge} data-testid="complaint-acknowledge">Acknowledge</Button></div> : null}
      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <article className={`card space-y-4 p-6 ${complaint.overdue ? 'border-red-400' : ''}`} data-testid="complaint-sheet">
        <header className="border-b border-slate-200 pb-3">
          <p className="text-xs font-semibold text-slate-500">Complaint</p>
          <h2 className="title-section break-all">{complaint.reference}</h2>
        </header>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div className="flex flex-wrap items-center gap-1"><dt className="inline font-semibold">Status: </dt><dd className="inline" data-testid="complaint-status"><Status status={complaint.status} /></dd><Overdue show={complaint.overdue} /></div>
          <div><dt className="inline font-semibold">Category: </dt><dd className="inline">{complaint.category_label}</dd></div>
          <div><dt className="inline font-semibold">Filed: </dt><dd className="inline">{formatDateTime(complaint.created_at)}</dd></div>
          <div><dt className="inline font-semibold">Due: </dt><dd className={`inline ${complaint.overdue ? 'font-bold text-red-800' : ''}`}>{dueText(complaint)}</dd></div>
          {complaint.tracking_no ? <div><dt className="inline font-semibold">Tracking number: </dt><dd className="inline">{complaint.tracking_no}</dd></div> : null}
          {complaint.acknowledged_at ? <div><dt className="inline font-semibold">Acknowledged: </dt><dd className="inline">{formatDateTime(complaint.acknowledged_at)}</dd></div> : null}
          {complaint.resolved_at ? <div><dt className="inline font-semibold">Resolved: </dt><dd className="inline">{formatDateTime(complaint.resolved_at)}</dd></div> : null}
          {/* DEF-11: full (Super Admin), masked by the server (Office Head), or Hidden (the field is not sent to other roles). */}
          <div><dt className="inline font-semibold">Name: </dt><dd className="inline" data-testid="complaint-contact-name">{contactValue(complaint, 'complainant_name')}</dd></div>
          <div><dt className="inline font-semibold">Email: </dt><dd className="inline break-all" data-testid="complaint-contact-email">{contactValue(complaint, 'complainant_email')}</dd></div>
        </dl>
        {delivery ? (
          <section aria-labelledby="complaint-delivery-heading" data-testid="complaint-delivery">
            <h3 id="complaint-delivery-heading" className="text-sm font-semibold">Emails to the citizen</h3>
            {delivery.couldNotEmail ? <p className="mt-1 text-sm font-semibold text-red-800" role="status" data-testid="complaint-could-not-email">{COULD_NOT_EMAIL}</p> : null}
            {delivery.noAddress ? <p className="mt-1 text-sm text-slate-700" data-testid="complaint-no-address">{NO_ADDRESS}</p> : (
              <ul className="mt-1 grid gap-1 text-sm sm:grid-cols-3">
                {delivery.rows.map((row) => (
                  <li key={row.key} data-testid={`complaint-delivery-${row.key}`}>
                    <span className="text-slate-600">{row.label}: </span>
                    <span className={row.state === 'FAILED' ? 'font-semibold text-red-800' : 'text-ink'}>{row.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
        <section><h3 className="text-sm font-semibold">What the citizen wrote</h3><p className="mt-1 whitespace-pre-wrap text-sm" data-testid="complaint-description">{complaint.description}</p></section>
        {complaint.reply ? <section><h3 className="text-sm font-semibold">Reply</h3><p className="mt-1 whitespace-pre-wrap text-sm" data-testid="complaint-reply">{complaint.reply}</p></section> : null}
      </article>
      {actions.resolve ? (
        <div className="flex justify-end">
          <Button disabled={Boolean(busy)} onClick={() => { setProblem(''); setConfirm(true); }} data-testid="complaint-resolve">Resolve with a reply</Button>
        </div>
      ) : null}
      <ConfirmDialog open={confirm} title="Resolve this complaint" confirmLabel="Resolve" busy={busy === 'resolve'} busyLabel="Resolving…" onConfirm={resolve} onCancel={() => setConfirm(false)}
        message="Write the reply to the complaint. A resolved complaint cannot be reopened.">
        <label htmlFor="complaint-reply" className="label mt-3">Reply<RequiredMark /></label>
        <textarea id="complaint-reply" className="input" rows={5} maxLength={REPLY_MAX} value={reply} onChange={(e) => setReply(e.target.value)} aria-required="true" aria-invalid={Boolean(problem)} aria-describedby={problem ? 'complaint-reply-error complaint-reply-count' : 'complaint-reply-count'} />
        <CharCounter id="complaint-reply-count" value={reply} max={REPLY_MAX} />
        <FieldError id="complaint-reply-error">{problem}</FieldError>
      </ConfirmDialog>
    </div>
  );
}

/** The reference in two short lines ("CMP-20261207-" over the code); a long DEF-10 B code is cut after two groups, full text on hover. */
function ReferenceCell({ reference }) {
  const ref = compactReference(reference);
  return (
    <span className="block td-primary tabular-nums leading-snug" title={ref.shortened ? ref.full : undefined} data-testid="complaint-reference-cell">
      <span aria-hidden={ref.shortened || undefined}>
        <span className="block whitespace-nowrap">{ref.head}</span>
        {ref.code ? <span className="block whitespace-nowrap">{ref.code}</span> : null}
      </span>
      {ref.shortened ? <span className="sr-only">{ref.full}</span> : null}
    </span>
  );
}

export default function ComplaintsPage({ user, setPageBack }) {
  const [offices, setOffices] = useState([]);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [list, setList] = useState({ items: [], total: 0, loading: true, error: '' });
  const [complaint, setComplaint] = useState(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const reload = useRef(0);
  const router = useRouter();
  const openId = useSearchParams().get('open'); // a notice opens its complaint straight away: /complaints?open=<id>
  const ownOffice = user.role === ROLES.OFFICE_HEAD || user.role === ROLES.OFFICE_STAFF;

  useEffect(() => { if (!ownOffice) apiFetch(user.role === ROLES.EXECUTIVE ? `${OFFICES_API}?monitoring=true` : OFFICES_API).then(({ items }) => setOffices(items ?? [])).catch(() => {}); }, [ownOffice, user.role]);
  const officeName = useMemo(() => new Map(offices.map((o) => [o.office_id, o.office_name])), [offices]);

  const load = useCallback(() => {
    const ticket = ++reload.current;
    setList((l) => ({ ...l, loading: true, error: '' }));
    listComplaintsForStaff({ ...filters, page, pageSize })
      .then((data) => { if (ticket === reload.current) setList({ items: data.items ?? [], total: data.total ?? 0, loading: false, error: '' }); })
      .catch((failure) => { if (ticket === reload.current) setList({ items: [], total: 0, loading: false, error: failureMessage(failure) }); });
  }, [filters, page, pageSize]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- read the list again when the filters or page change (load also serves "Back")
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!setPageBack) return undefined;
    setPageBack(complaint ? () => () => { setComplaint(null); load(); } : null);
    return () => setPageBack(null);
  }, [complaint, load, setPageBack]);

  async function open(target) {
    setOpening(true); setError('');
    try { setComplaint(await getComplaintForStaff(target.complaint_id)); } catch (failure) { setError(failureMessage(failure)); } finally { setOpening(false); }
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- open the complaint a notice pointed at, then clear the address so the same notice can open it again
  useEffect(() => { if (openId && /^[0-9a-f-]{36}$/i.test(openId)) { router.replace('/complaints'); open({ complaint_id: openId }); } }, [openId]);
  const setFilter = (key) => (event) => { setPage(1); setFilters((f) => ({ ...f, [key]: event.target.value })); };

  if (complaint) return <Detail key={complaint.complaint_id} complaint={complaint} role={user.role} onChanged={setComplaint} />;

  const columns = [
    { key: 'reference', header: 'Reference', width: '13rem', render: (c) => <ReferenceCell reference={c.reference} /> },
    ...(ownOffice ? [] : [{ key: 'office', header: 'Office', className: 'break-words', render: (c) => officeName.get(c.office_id) ?? '-' }]),
    { key: 'category', header: 'Category', width: ownOffice ? undefined : '13rem', className: 'break-words', render: (c) => c.category_label },
    { key: 'filed', header: 'Filed', width: '9rem', render: (c) => <DateTimeCell value={c.created_at} /> },
    { key: 'due', header: 'Due', width: '9rem', render: (c) => <DateTimeCell text={dueText(c)} className={c.overdue ? 'font-semibold text-red-700' : ''} /> },
    { key: 'status', header: 'Status', width: '10.5rem', render: (c) => <span className="inline-flex flex-wrap items-center gap-y-1"><Status status={c.status} /><Overdue show={c.overdue} /></span> },
    { key: 'open', header: <span className="sr-only">Actions</span>, width: '4.5rem', align: 'right', render: (c) => <button type="button" className="row-action" onClick={() => open(c)} disabled={opening} aria-label={`View complaint ${c.reference}`}>View</button> },
  ];
  const filtered = Boolean(filters.officeId || filters.status || filters.overdue);

  return (
    <div className="space-y-4">
      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <FilterBar label="Complaint filters" data-testid="complaint-filters" dirty={filtered} onClear={() => { setFilters(NO_FILTERS); setPage(1); }}>
        {!ownOffice ? (
          <div className="w-full sm:w-64"><label htmlFor="cf-office" className="label">Office</label>
            <select id="cf-office" className="input select-chevron" value={filters.officeId} onChange={setFilter('officeId')}>
              <option value="">All offices</option>
              {offices.map((o) => <option key={o.office_id} value={o.office_id}>{o.office_name}</option>)}
            </select></div>
        ) : null}
        <div className="w-full sm:w-48"><label htmlFor="cf-status" className="label">Status</label>
          <select id="cf-status" className="input select-chevron" value={filters.status} onChange={setFilter('status')}>
            {STATUS_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></div>
        <label className="flex min-h-[38px] items-center gap-2 text-sm text-slate-700"><Checkbox checked={filters.overdue} onChange={(e) => { setPage(1); setFilters((f) => ({ ...f, overdue: e.target.checked })); }} /> Overdue only</label>
      </FilterBar>
      <DataTable label="Complaints" columns={columns} data={list.items} keyExtractor={(c) => c.complaint_id} loading={list.loading} error={list.error || null}
        rowClassName={(c) => (c.overdue ? 'bg-red-50' : '')}
        emptyVariant={filtered ? 'search' : 'neutral'}
        emptyIcon={filtered ? 'search' : 'inbox'}
        emptyTitle={filtered ? 'No Matching Complaints Found' : 'No Complaints Yet'}
        emptyMessage={filtered ? 'No complaints match your current filter selections.' : 'There are currently no citizen complaints recorded for this scope.'}
        emptyActionLabel={filtered ? 'Clear Filters' : null}
        onEmptyAction={filtered ? () => { setFilters(NO_FILTERS); setPage(1); } : null}
        minWidth={ownOffice ? '63rem' : '76rem'}
        pagination={{ page, pageSize, total: list.total, onPage: setPage, onPageSizeChange: (n) => { setPageSize(n); setPage(1); } }} />
      {!canHandleComplaints(user.role) ? <p className="text-xs text-slate-500">You can read complaints here. Super Admin and Office Heads acknowledge and resolve them.</p> : null}
    </div>
  );
}
