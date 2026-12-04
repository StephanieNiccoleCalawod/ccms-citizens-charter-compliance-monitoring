'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ROLES } from 'ccms-shared/roles';
import { getCachedOffices, getCachedServices } from '../../lib/api/catalogue.js';
import { createPersonalReport, deletePersonalReport, deleteReport, previewOfficeReport, getPersonalReport, getReport, listPersonalReports, listReports } from '../../lib/api/reports.js';
import { formatDate, formatDateRange, formatDateTime } from '../../lib/ui/date-format.js';
import {
  PERIOD_ANCHOR_HINT, PERIOD_TYPES_WITH_TERM, STATUS_LABEL, WHOLE_OFFICE, WHOLE_SERVICE, buildGenerateBody, canManageReports,
  failureMessage, generateErrors, periodBounds, periodText, periodTypeLabel, reportScopeLabel,
} from '../../lib/ui/reports.js';
import { serviceFilterOptions } from '../../lib/ui/service-performance.js';
import { setPersistentValue, usePersistentState } from '../../lib/ui/persistent-state.js';
import { setViewedReport } from '../../lib/ui/report-view-store.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import { FieldError, RequiredMark } from '../forms/Field.js';
import FilterBar from '../forms/FilterBar.js';
import SearchableSelect from '../forms/SearchableSelect.js';
import Button from '../ui/Button.js';
import EmptyState from '../ui/EmptyState.js';
import Modal from '../modals/Modal.js';
import StatusBadge from '../ui/StatusBadge.js';
import DataTable from '../ui/DataTable.js';
import RowActionMenu from '../ui/RowActionMenu.js';
import ConfirmDialog from '../dialogs/ConfirmDialog.js';
import PeopleReport from './PeopleReport.js';
import ServiceDetailReport from './ServiceDetailReport.js';
import MyLogReport from './MyLogReport.js';
import SubmissionWindowPanel from './SubmissionWindowPanel.js';
import AcademicTermSelect from '../forms/AcademicTermSelect.js';
import { useTermsResult } from '../forms/TermPeriodOptions.js';
import { isTermChoice, termPeriodText } from '../../lib/ui/term-period.js';
import { canSeePeopleReport } from '../../lib/ui/people-report.js';

// Reports (CC029 / CC030 / CC031). Office Head and Super Admin generate, publish and correct; the Executive reads
// published reports of every office. One shared Generate Report modal covers both the official office report and
// Report by Person (PeopleReport.js, reused here rather than re-implemented) behind a Report Type choice; there is
// no separate "Reports by person" section on this page any more. Generate Report and Open both land on the
// dedicated /reports/view page (see ReportView.js); this page is the list, the Status filter and the modal, and
// its state survives the round trip there and back (see usePersistentState).
const PAGE_SIZE = 20;
const NO_DRAFT = { officeId: '', serviceId: WHOLE_SERVICE, periodType: 'weekly', termValue: '', date: '', from: '', to: '' };

export default function ReportsPage({ user }) {
  return <ReportsContent user={user} personalOnly={user.role === ROLES.OFFICE_STAFF} />;
}

function ReportsContent({ user, personalOnly }) {
  const manage = canManageReports(user.role);
  const router = useRouter();
  const [offices, setOffices] = useState([]);
  // Personal drafts and official office reports have different valid statuses. Keep their remembered filters
  // separate so a previous official "Superseded" selection cannot make a staff member's personal list fail.
  const listStateKey = personalOnly ? 'reports-page:personal' : 'reports-page:office';
  const [filters, setFilters] = usePersistentState(`${listStateKey}:filters`, { status: '' }); // the listing's own filter: Status only
  const [page, setPage] = usePersistentState(`${listStateKey}:page`, 1);
  const [pageSize, setPageSize] = usePersistentState(`${listStateKey}:pageSize`, PAGE_SIZE);
  const [list, setList] = useState({ items: [], total: 0, loading: true, error: '' });
  const [opening, setOpening] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [submissionWindowModalOpen, setSubmissionWindowModalOpen] = useState(false);
  const [submissionWindowSaving, setSubmissionWindowSaving] = useState(false);
  const [personFormState, setPersonFormState] = useState({ loading: false, canSubmit: false });
  const [serviceDetailFormState, setServiceDetailFormState] = useState({ loading: false, canSubmit: false });
  const [myLogFormState, setMyLogFormState] = useState({ loading: false, canSubmit: false });
  const [reportFor, setReportFor] = usePersistentState('reports-page:reportFor', 'office'); // which fields the modal shows: 'office' | 'service_detail' | 'my_log' | 'person'
  const [draft, setDraft] = usePersistentState('reports-page:draft', NO_DRAFT); // Office/Period and its date(s), applied only on Generate Report
  const [genError, setGenError] = useState('');
  const [showFieldErrors, setShowFieldErrors] = useState(false);
  const generatingRef = useRef(false);
  const reload = useRef(0);
  const termState = useTermsResult();
  const generateButtonRef = useRef(null);
  const submissionWindowButtonRef = useRef(null);
  const staffTransactionReports = user.role === ROLES.OFFICE_STAFF;
  // Super Admin and Office Head receive exactly the requested Office Report / Report by Person choices.
  // Office Staff generate their own Transaction Report without a report-type selector.
  const reportTypeOptions = manage && canSeePeopleReport(user.role)
    ? [{ value: 'office', label: 'Office Report' }, { value: 'person', label: 'Report by Person' }, { value: 'service_detail', label: 'Service Detail Report' }]
    : staffTransactionReports ? [{ value: 'my_log', label: 'Transaction Report' }] : [];
  const canChooseReportType = reportTypeOptions.length > 1;
  const canGenerateForRole = manage || staffTransactionReports;
  // A choice persisted from a previous role/session that is no longer offered falls back to the first valid one,
  // instead of silently rendering fields this role could never submit.
  const effectiveReportFor = canChooseReportType
    ? (reportTypeOptions.some((o) => o.value === reportFor) ? reportFor : reportTypeOptions[0].value)
    : (reportTypeOptions[0]?.value ?? 'person');
  const headOfficeReport = user.role === ROLES.OFFICE_HEAD && effectiveReportFor === 'office';
  const dateRowClass = headOfficeReport ? 'grid w-full grid-cols-2 gap-4' : 'flex w-full flex-col gap-4 sm:flex-row';
  const showList = true;
  // A report is saved on the detail page, but its list state lives here. Write the backing store immediately as
  // well as this component's state so the first list request after the round trip is always page one.
  const resetListToFirstPage = useCallback(() => {
    setPersistentValue(`${listStateKey}:page`, 1);
    setPage(1);
  }, [listStateKey, setPage]);

  useEffect(() => { getCachedOffices().then((items) => setOffices(items ?? [])).catch(() => {}); }, []);
  // Office Head's Service field: every active service of their own office (Whole Service, the default, plus a
  // named one - Reports-module plan, decision 1). Super Admin never sees this field at all.
  const [services, setServices] = useState([]);
  useEffect(() => {
    if (user.role !== ROLES.OFFICE_HEAD) return undefined;
    let cancelled = false;
    getCachedServices().then((items) => !cancelled && setServices((items ?? []).filter((s) => s.is_active !== false))).catch(() => !cancelled && setServices([]));
    return () => { cancelled = true; };
  }, [user.role]);
  const serviceOptions = useMemo(() => serviceFilterOptions(services, user.officeId), [services, user.officeId]);
  // Native option popups cannot reliably wrap the long Citizen's Charter service and office names. These lists
  // stay page-rendered, so they match the field width inside the Generate Report modal and can scroll instead.
  const reportServiceOptions = useMemo(() => [{ value: WHOLE_SERVICE, label: 'Whole Service' }, ...serviceOptions], [serviceOptions]);
  const reportOfficeOptions = useMemo(() => [
    { value: '', label: 'Choose an office' },
    { value: WHOLE_OFFICE, label: 'Whole Office' },
    ...offices.map((office) => ({ value: office.office_id, label: office.office_name })),
  ], [offices]);
  const officeName = useMemo(() => new Map(offices.map((o) => [o.office_id, o.office_name])), [offices]);
  const personalEntry = useCallback((saved) => ({
    kind: 'person',
    report: saved.figures ?? saved.report,
    officeName: officeName.get(saved.office_id) ?? '',
    personName: saved.person_name ?? user.fullName,
    generatedBy: user.fullName,
    persisted: { reportId: saved.report_id, status: saved.status, publishedAt: saved.published_at },
  }), [officeName, user.fullName]);
  const transactionEntry = useCallback((saved) => ({
    kind: 'staff-transaction',
    report: saved.figures ?? saved.report,
    officeName: officeName.get(saved.office_id) ?? '',
    persisted: { reportId: saved.report_id, status: saved.status, publishedAt: saved.published_at },
  }), [officeName]);

  const load = useCallback(() => {
    if (!showList) { setList({ items: [], total: 0, loading: false, error: '' }); return; }
    const ticket = ++reload.current;
    setList((l) => ({ ...l, loading: true, error: '' }));
    const read = personalOnly ? listPersonalReports({ status: filters.status, page, pageSize }) : listReports({ status: filters.status, page, pageSize });
    read
      .then((data) => { if (ticket === reload.current) setList({ items: data.items ?? [], total: data.total ?? 0, loading: false, error: '' }); })
      .catch((failure) => { if (ticket === reload.current) setList({ items: [], total: 0, loading: false, error: failureMessage(failure) }); });
  }, [filters, page, pageSize, personalOnly, showList]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- read the list again when the filters or page change
  useEffect(() => { load(); }, [load]);

  // Opening an existing report from the table: fetch it (if the row did not already carry its figures), hand it
  // to the dedicated report page, and navigate there - the list and its Status filter stay exactly as they are.
  async function open(target) {
    setOpening(true); setError('');
    try {
      if (personalOnly || target.kind === 'transaction') {
        const full = target.figures || target.report ? target : await getPersonalReport(target.report_id);
        setViewedReport(full.kind === 'transaction' ? transactionEntry(full) : personalEntry(full));
        router.push(`/reports/view?personal=${encodeURIComponent(full.report_id)}`);
        return;
      }
      const full = target.figures ? target : await getReport(target.report_id);
      setViewedReport({ kind: 'office', report: full, generatedBy: user.fullName });
      router.push(`/reports/view?report=${encodeURIComponent(full.report_id)}`);
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setOpening(false);
    }
  }

  function openSavedPersonalReport(saved) {
    setReportModalOpen(false);
    resetListToFirstPage();
    setViewedReport(saved.kind === 'transaction' ? transactionEntry(saved) : personalEntry(saved));
    router.push(`/reports/view?personal=${encodeURIComponent(saved.report_id)}`);
  }
  const setDraftField = (key) => (event) => setDraft((d) => ({ ...d, [key]: event.target.value }));

  function openGenerateModal() {
    setGenError('');
    setShowFieldErrors(false);
    setReportModalOpen(true);
  }

  // Super Admin: a named office or the explicit WHOLE_OFFICE choice. Office Head: always their own office.
  const genOfficeId = user.role === ROLES.OFFICE_HEAD ? user.officeId : draft.officeId;
  const isAcademicTerm = draft.periodType === 'academic_term';
  const selectedTerm = isAcademicTerm && isTermChoice(draft.termValue)
    ? termState.terms.find((term) => `term:${term.code}` === draft.termValue)
    : null;
  const needsAnchorDate = !isAcademicTerm && draft.periodType !== 'custom';
  // Weekly/Monthly/Half-year/Annual are always generated from a computed, non-custom range (Oversight only ever
  // resolves those four kinds of period from one anchor date, never an arbitrary pair - see periodBounds), so From
  // and To there show that computed range rather than two independently free dates; only Custom dates and Academic
  // term are exempt from this (a term needs neither). Nothing is computed, and the range stays blank, until a
  // reference date is actually chosen - it is never silently defaulted to today.
  const bounds = needsAnchorDate && draft.date ? periodBounds(draft.periodType, draft.date) : null;
  // The value actually sent/validated as "periodType": the chosen term once Academic term has one, the plain type
  // otherwise - buildGenerateBody/periodBounds already understand "term:<code>" in this shape.
  const resolvedPeriodType = isAcademicTerm && selectedTerm ? draft.termValue : (isAcademicTerm ? '' : draft.periodType);
  const generatedFieldErrors = generateErrors({
    officeId: genOfficeId,
    periodType: resolvedPeriodType,
    from: draft.periodType === 'custom' ? draft.from : bounds?.from,
    to: draft.periodType === 'custom' ? draft.to : bounds?.to,
    dateRequired: needsAnchorDate,
  });
  const fieldErrors = isAcademicTerm && generatedFieldErrors.periodType
    ? (({ periodType: _periodType, ...errors }) => ({ ...errors, termValue: 'Choose an academic term.' }))(generatedFieldErrors)
    : generatedFieldErrors;
  const canGenerate = Object.keys(fieldErrors).length === 0;

  function setPeriodTypeField(value) {
    setDraft((d) => ({ ...d, periodType: value, termValue: value === 'academic_term' ? d.termValue : '' })); // clear the term when switching away
  }

  // The line shown before Generate Report: the exact range about to be generated, written out in full
  // ("November 23–29, 2026"), or the term's own wording when that is what was chosen.
  const previewText = useMemo(() => {
    if (isAcademicTerm) return selectedTerm ? termPeriodText(draft.termValue, termState.terms) : '';
    if (draft.periodType === 'custom') return draft.from && draft.to && draft.from <= draft.to ? formatDateRange(draft.from, draft.to) : '';
    return bounds ? formatDateRange(bounds.from, bounds.to) : '';
    // eslint-disable-next-line react-hooks/exhaustive-deps -- bounds is derived from draft.periodType/date each render
  }, [isAcademicTerm, selectedTerm, draft.periodType, draft.date, draft.from, draft.to, draft.termValue, termState.terms, bounds]);

  // Generates the official office report for exactly what the dialog shows: Whole Office/a named office (plus,
  // for an Office Head, Whole Service or a named service), and either the period type with its computed range,
  // Custom dates' From/To, or a term. On success the dialog closes and the new report is shown on the dedicated
  // report page, not inline here.
  async function generate() {
    if (generatingRef.current) return;
    if (!canGenerate) {
      setShowFieldErrors(true);
      const ids = { officeId: 'rf-office', periodType: 'rf-period', termValue: 'rf-term', date: 'rf-from', from: 'rf-from', to: 'rf-to' };
      document.getElementById(ids[Object.keys(fieldErrors)[0]])?.focus();
      return;
    }
    generatingRef.current = true;
    setGenerating(true); setGenError('');
    try {
      const result = await previewOfficeReport(buildGenerateBody({
        officeId: genOfficeId,
        serviceId: user.role === ROLES.OFFICE_HEAD ? draft.serviceId : undefined,
        periodType: resolvedPeriodType,
        date: needsAnchorDate ? (draft.date || undefined) : undefined,
        from: draft.periodType === 'custom' ? draft.from : undefined,
        to: draft.periodType === 'custom' ? draft.to : undefined,
      }));
      setReportModalOpen(false);
      resetListToFirstPage();
      setViewedReport({ kind: 'office', report: result, generatedBy: user.fullName });
      router.push('/reports/view');
    } catch (failure) {
      setGenError(failureMessage(failure));
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  }

  function requestDelete(target) {
    setDeleteError('');
    setDeleteTarget(target);
  }

  async function deleteDraft() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      // Transaction Reports are personal reports even in the combined manager list; all other rows use the
      // office-report endpoint. Both server endpoints independently refuse non-draft reports.
      if (personalOnly || deleteTarget.kind === 'transaction') await deletePersonalReport(deleteTarget.report_id);
      else await deleteReport(deleteTarget.report_id);
      setDeleteTarget(null);
      setError('');
      if (list.items.length <= 1 && page > 1) setPage(page - 1);
      else load();
    } catch (failure) {
      setDeleteError(failureMessage(failure));
    } finally {
      setDeleting(false);
    }
  }

  function actionMenu(report) {
    const deletable = ['DRAFT', 'SAVED'].includes(report.status) && (personalOnly || manage);
    const kindLabel = report.kind === 'transaction' ? 'Transaction Report' : 'Report';
    return (
      <RowActionMenu
        label={`Actions for ${kindLabel}`}
        data-testid={`report-actions-${report.report_id}`}
        disabled={opening || deleting}
        items={[
          { label: 'View', onSelect: () => open(report), disabled: opening },
          ...(deletable ? [{ label: 'Delete', danger: true, onSelect: () => requestDelete(report), disabled: deleting }] : []),
        ]}
      />
    );
  }

  const officeColumns = [
    ...(manage ? [
      { key: 'kind', header: 'Report', render: (r) => r.kind === 'transaction' ? 'Transaction Report' : <div>Office Report<div className="text-xs text-slate-500">{r.generated_by && user.id && String(r.generated_by).toLowerCase() === String(user.id).toLowerCase() ? 'Generated by you' : `Generated by ${r.generated_by_name || 'Unknown'}`}</div></div> },
      { key: 'person', header: 'Staff member', render: (r) => r.kind === 'transaction' ? (r.person_name ?? '—') : '—' },
    ] : []),
    { key: 'office', header: 'Office', render: (r) => <span className="td-primary">{reportScopeLabel({ ...r, office_name: r.office_name ?? officeName.get(r.office_id) })}</span> },
    { key: 'period', header: 'Period', render: (r) => r.kind === 'transaction' ? formatDateRange(r.from, r.to) : `${periodTypeLabel(r.period_type)}, ${periodText(r)}` },
    { key: 'version', header: 'Version', align: 'right', className: 'tabular-nums', render: (r) => r.version ?? '—' },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge variant={r.status}>{STATUS_LABEL[r.status] ?? r.status}</StatusBadge> },
    { key: 'generated', header: 'Generated', className: 'whitespace-nowrap tabular-nums', render: (r) => <span data-testid={`report-generated-${r.report_id}`}>{formatDateTime(r.generated_at) || '-'}</span> },
    { key: 'published', header: 'Published', className: 'tabular-nums', render: (r) => (r.published_at ? formatDate(r.published_at.slice(0, 10)) : '-') },
    { key: 'open', header: <span className="sr-only">Actions</span>, align: 'right', render: actionMenu },
  ];
  const personalColumns = [
    { key: 'kind', header: 'Report', render: (r) => <span className="td-primary">{r.kind === 'transaction' ? 'Transaction Report' : 'Report by Person'}</span> },
    { key: 'period', header: 'Period', render: (r) => formatDateRange(r.from, r.to) },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge variant={r.status}>{STATUS_LABEL[r.status] ?? r.status}</StatusBadge> },
    { key: 'generated', header: 'Generated', className: 'whitespace-nowrap tabular-nums', render: (r) => <span data-testid={`report-generated-${r.report_id}`}>{formatDateTime(r.generated_at) || '-'}</span> },
    { key: 'uploaded', header: 'Uploaded', className: 'tabular-nums', render: (r) => (r.published_at ? formatDate(r.published_at.slice(0, 10)) : '-') },
    { key: 'open', header: <span className="sr-only">Actions</span>, align: 'right', render: actionMenu },
  ];
  const statuses = Object.entries(STATUS_LABEL).filter(([value]) => personalOnly ? !['SUPERSEDED', 'SAVED'].includes(value) : true);

  return (
    <div className="space-y-4">
      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <FilterBar
        label="Report actions"
        data-testid="report-filters"
        actions={canGenerateForRole ? (
          <div className="flex w-full flex-wrap justify-end gap-2 sm:w-auto">
            {manage ? (
              <Button
                ref={submissionWindowButtonRef}
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() => setSubmissionWindowModalOpen(true)}
                data-testid="manage-submission-window"
              >
                Manage submission window
              </Button>
            ) : null}
            <Button
              ref={generateButtonRef}
              className="w-full sm:w-auto"
              onClick={openGenerateModal}
              loading={generating}
              loadingLabel="Generating…"
              data-testid="report-generate"
            >
              Generate Report
            </Button>
          </div>
        ) : null}
      >
        {showList ? (
          <div className="w-full sm:w-56">
            <label htmlFor="report-status-filter" className="label">Status</label>
            <select id="report-status-filter" className="input select-chevron" value={filters.status}
              onChange={(event) => { setFilters({ status: event.target.value }); setPage(1); }}>
              <option value="">All</option>
              {statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        ) : null}
      </FilterBar>
      {showList ? (
        <DataTable
          label="Reports"
          columns={personalOnly ? personalColumns : officeColumns}
          data={list.items}
          keyExtractor={(r) => r.report_id}
          loading={list.loading}
          error={list.error || null}
          emptyVariant={filters.status ? 'search' : 'neutral'}
          emptyIcon={filters.status ? 'search' : 'document'}
          emptyTitle={filters.status ? 'No Matching Reports Found' : (personalOnly ? 'No Personal Reports Yet' : (manage ? 'No Reports Yet' : 'No Published Reports Yet'))}
          emptyMessage={filters.status ? 'No reports match the selected status filter.' : (personalOnly ? 'Generate your report to save it as a draft.' : (manage ? 'No reports yet. Generate one above.' : 'No published reports yet.'))}
          emptyActionLabel={filters.status ? 'Clear Filter' : (canGenerateForRole ? (personalOnly ? 'Generate Report' : 'Generate Report') : null)}
          onEmptyAction={filters.status ? () => { setFilters({ status: '' }); setPage(1); } : (canGenerateForRole ? openGenerateModal : null)}
          emptyActionVariant={filters.status ? 'secondary' : 'primary'}
          minWidth="44rem"
          pagination={{ page, pageSize, total: list.total, onPage: setPage, onPageSizeChange: (n) => { setPageSize(n); setPage(1); } }}
        />
      ) : (
        <EmptyState
          icon="document"
          title="Transaction Report"
          description="Generate a printable log of the transactions you started or ended for any date range up to one year."
          actionLabel="Generate Report"
          onAction={openGenerateModal}
        />
      )}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete draft report?"
        message="This will permanently delete the draft report. Published reports cannot be deleted."
        confirmLabel="Delete"
        danger
        busy={deleting}
        busyLabel="Deleting…"
        onConfirm={deleteDraft}
        onCancel={() => { if (!deleting) { setDeleteTarget(null); setDeleteError(''); } }}
      >
        {deleteError ? <p className="mt-3 text-sm text-red-700" role="alert">{deleteError}</p> : null}
      </ConfirmDialog>
      {canGenerateForRole ? (
        <Modal
          open={reportModalOpen}
          onClose={generating || personFormState.loading || serviceDetailFormState.loading || myLogFormState.loading ? undefined : () => setReportModalOpen(false)}
          title={
            effectiveReportFor === 'person' ? 'Report by person'
              : effectiveReportFor === 'service_detail' ? 'Service detail report'
                : effectiveReportFor === 'my_log' ? 'Transaction Report'
                  : 'Generate office report'
          }
          showClose={!generating && !personFormState.loading && !serviceDetailFormState.loading && !myLogFormState.loading}
          returnFocusRef={generateButtonRef}
          footer={
            effectiveReportFor === 'person' ? (
              <>
                <Button variant="secondary" onClick={() => setReportModalOpen(false)} disabled={personFormState.loading}>Cancel</Button>
                <Button type="submit" form="people-report-form" loading={personFormState.loading} loadingLabel="Generating…" disabled={!personFormState.canSubmit} data-testid="people-run">Generate Report</Button>
              </>
            ) : effectiveReportFor === 'service_detail' ? (
              <>
                <Button variant="secondary" onClick={() => setReportModalOpen(false)} disabled={serviceDetailFormState.loading}>Cancel</Button>
                <Button type="submit" form="service-detail-report-form" loading={serviceDetailFormState.loading} loadingLabel="Generating…" disabled={!serviceDetailFormState.canSubmit} data-testid="service-detail-run">Generate Report</Button>
              </>
            ) : effectiveReportFor === 'my_log' ? (
              <>
                <Button variant="secondary" onClick={() => setReportModalOpen(false)} disabled={myLogFormState.loading}>Cancel</Button>
                <Button type="submit" form="my-log-report-form" loading={myLogFormState.loading} loadingLabel="Generating…" disabled={!myLogFormState.canSubmit} data-testid="my-log-run">Generate Report</Button>
              </>
            ) : (
              <>
                <Button variant="secondary" onClick={() => setReportModalOpen(false)} disabled={generating}>Cancel</Button>
                <Button onClick={generate} loading={generating} loadingLabel="Generating…" disabled={generating} data-testid="report-generate-confirm">Generate Report</Button>
              </>
            )
          }
        >
          <div className="space-y-4">
            {headOfficeReport ? (
              <div>
                <span className="label">Office</span>
                <p className="text-sm text-slate-900" data-testid="rf-office-readonly">{officeName.get(user.officeId) ?? '—'}</p>
              </div>
            ) : null}
            {canChooseReportType ? (
              <div className="w-full sm:w-64">
                <label htmlFor="rf-report-for" className="label">Report Type<RequiredMark /></label>
                <select
                  id="rf-report-for"
                  className="input select-chevron"
                  value={reportFor}
                  onChange={(event) => setReportFor(event.target.value)}
                  data-testid="report-for"
                >
                  {reportTypeOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
            ) : null}

            {effectiveReportFor === 'person' ? (
              <PeopleReport
                user={user}
                offices={offices}
                hideHeading
                compact
                persistKey="modal"
                formId="people-report-form"
                onStateChange={setPersonFormState}
                saveDraft={personalOnly ? createPersonalReport : undefined}
                onGenerated={personalOnly ? openSavedPersonalReport : () => setReportModalOpen(false)}
              />
            ) : effectiveReportFor === 'service_detail' ? (
              <ServiceDetailReport
                user={user}
                offices={offices}
                hideHeading
                compact
                persistKey="modal"
                formId="service-detail-report-form"
                onStateChange={setServiceDetailFormState}
                onGenerated={() => setReportModalOpen(false)}
              />
            ) : effectiveReportFor === 'my_log' ? (
              <MyLogReport
                user={user}
                offices={offices}
                hideHeading
                compact
                persistKey="modal"
                formId="my-log-report-form"
                onStateChange={setMyLogFormState}
                onGenerated={() => setReportModalOpen(false)}
              />
            ) : (
              <>
                <ErrorBanner message={genError} onDismiss={() => setGenError('')} />
                <div className="flex flex-wrap gap-4">
                  {user.role === ROLES.OFFICE_HEAD ? (
                    <div className="w-full"><label htmlFor="rf-service" className="label">Service<RequiredMark /></label>
                      <SearchableSelect
                        id="rf-service"
                        options={reportServiceOptions}
                        value={draft.serviceId}
                        onChange={(value) => setDraft((current) => ({ ...current, serviceId: value }))}
                        placeholder="Whole Service"
                        noMatchText="No service matches what you typed."
                        clearable={false}
                        required
                        data-testid="rf-service"
                      /></div>
                  ) : (
                    <div className="w-full sm:w-64"><label htmlFor="rf-office" className="label">Office<RequiredMark /></label>
                      <SearchableSelect
                        id="rf-office"
                        options={reportOfficeOptions}
                        value={draft.officeId}
                        onChange={(value) => setDraft((current) => ({ ...current, officeId: value }))}
                        placeholder="Choose an office"
                        noMatchText="No office matches what you typed."
                        clearable={false}
                        required
                        invalid={showFieldErrors && !!fieldErrors.officeId}
                        describedBy={showFieldErrors && fieldErrors.officeId ? 'rf-office-error' : undefined}
                        data-testid="rf-office"
                      /><FieldError id="rf-office-error">{showFieldErrors && fieldErrors.officeId}</FieldError></div>
                  )}
                  <div className="w-full sm:w-64"><label htmlFor="rf-period" className="label">Period type<RequiredMark /></label>
                    <select id="rf-period" className="input select-chevron" value={draft.periodType} onChange={(event) => setPeriodTypeField(event.target.value)} aria-invalid={showFieldErrors && !!fieldErrors.periodType} aria-describedby={showFieldErrors && fieldErrors.periodType ? 'rf-period-error' : undefined}>
                      {PERIOD_TYPES_WITH_TERM.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                    </select>
                    <FieldError id="rf-period-error">{showFieldErrors && fieldErrors.periodType}</FieldError>
                  </div>
                  {isAcademicTerm ? (
                    <>
                      <AcademicTermSelect id="rf-term" terms={termState.terms} loaded={termState.loaded} error={termState.error} value={draft.termValue} invalid={showFieldErrors && !!fieldErrors.termValue} describedBy={showFieldErrors && fieldErrors.termValue ? 'rf-term-error' : undefined} onChange={(value) => setDraft((d) => ({ ...d, termValue: value }))} />
                      <FieldError id="rf-term-error">{showFieldErrors && fieldErrors.termValue}</FieldError>
                      <div className={dateRowClass}>
                        <div className="min-w-0 flex-1"><label htmlFor="rf-term-from" className="label">From<RequiredMark /></label>
                          <input id="rf-term-from" type="date" className="input" value={selectedTerm?.from ?? ''} readOnly aria-readonly="true" aria-describedby="rf-term-from-hint" />
                          <p id="rf-term-from-hint" className="mt-1 text-xs text-slate-500">Set by the selected academic term.</p></div>
                        <div className="min-w-0 flex-1"><label htmlFor="rf-term-to" className="label">To<RequiredMark /></label>
                          <input id="rf-term-to" type="date" className="input" value={selectedTerm?.to ?? ''} readOnly aria-readonly="true" aria-describedby="rf-term-to-hint" />
                          <p id="rf-term-to-hint" className="mt-1 text-xs text-slate-500">Set by the selected academic term.</p></div>
                      </div>
                    </>
                  ) : (
                    <div className={dateRowClass}>
                      <div className="min-w-0 flex-1"><label htmlFor="rf-from" className="label">From<RequiredMark /></label>
                        <input id="rf-from" type="date" className="input" aria-describedby={showFieldErrors && (fieldErrors.from || fieldErrors.date) ? 'rf-from-hint rf-from-error' : 'rf-from-hint'} aria-invalid={showFieldErrors && !!(fieldErrors.from || fieldErrors.date)}
                          value={draft.periodType === 'custom' ? draft.from : (bounds?.from ?? '')}
                          max={draft.periodType === 'custom' ? (draft.to || undefined) : undefined}
                          onChange={draft.periodType === 'custom' ? setDraftField('from') : setDraftField('date')} />
                        <p id="rf-from-hint" className="mt-1 text-xs text-slate-500">{draft.periodType === 'custom' ? 'MM/DD/YYYY' : PERIOD_ANCHOR_HINT[draft.periodType]}</p><FieldError id="rf-from-error">{showFieldErrors && (fieldErrors.from || fieldErrors.date)}</FieldError></div>
                      <div className="min-w-0 flex-1"><label htmlFor="rf-to" className="label">To<RequiredMark /></label>
                        <input id="rf-to" type="date" className="input" aria-describedby={showFieldErrors && fieldErrors.to ? 'rf-to-hint rf-to-error' : 'rf-to-hint'} aria-invalid={showFieldErrors && !!fieldErrors.to}
                          value={draft.periodType === 'custom' ? draft.to : (bounds?.to ?? '')}
                          min={draft.periodType === 'custom' ? (draft.from || undefined) : undefined}
                          disabled={draft.periodType !== 'custom'}
                          onChange={draft.periodType === 'custom' ? setDraftField('to') : undefined} />
                        <p id="rf-to-hint" className="mt-1 text-xs text-slate-500">{draft.periodType === 'custom' ? 'MM/DD/YYYY' : 'The end date is automatically calculated based on the selected period.'}</p><FieldError id="rf-to-error">{showFieldErrors && fieldErrors.to}</FieldError></div>
                    </div>
                  )}
                </div>
                {previewText ? <p className="text-sm text-slate-600" data-testid="report-generate-preview">{previewText}</p> : null}
              </>
            )}
          </div>
        </Modal>
      ) : null}
      {manage ? (
        <Modal
          open={submissionWindowModalOpen}
          title="Staff report submission window"
          onClose={submissionWindowSaving ? undefined : () => { setSubmissionWindowSaving(false); setSubmissionWindowModalOpen(false); }}
          showClose={!submissionWindowSaving}
          returnFocusRef={submissionWindowButtonRef}
          widthClass="max-w-2xl"
        >
          <SubmissionWindowPanel
            user={user}
            offices={offices}
            onSavingChange={setSubmissionWindowSaving}
            onSaved={() => { setSubmissionWindowSaving(false); setSubmissionWindowModalOpen(false); }}
          />
        </Modal>
      ) : null}
    </div>
  );
}
