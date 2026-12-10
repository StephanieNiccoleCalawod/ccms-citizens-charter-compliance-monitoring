'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { showActionFailure, showActionSuccess } from '../../lib/ui/action-result.js';
import { notify } from '../../lib/ui/notify.js';
import { CONFIRM } from '../../lib/ui/tier1-confirm.js';
import { ROLES } from 'ccms-shared/roles';
import { createPersonalReport, getMyLog, getPersonalReport, getReport, getSubmissionWindow, previewStaffTransactions, publishPersonalReport, publishOfficePreview, publishSavedSnapshot, saveExistingOfficeReport, saveOfficeReport } from '../../lib/api/reports.js';
import { getCachedOffices } from '../../lib/api/catalogue.js';
import { peopleReportAllOffices } from 'ccms-shared/report-tables';
import { failureMessage, submissionWindowStatus } from '../../lib/ui/reports.js';
import { downloadReportFile, personExport, transactionExport } from '../../lib/ui/report-download.js';
import DownloadReportMenu from './DownloadReportMenu.js';
import { getViewedReport, setViewedReport } from '../../lib/ui/report-view-store.js';
import { setPersistentValue } from '../../lib/ui/persistent-state.js';
import Button from '../ui/Button.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import ConfirmDialog from '../dialogs/ConfirmDialog.js';
import StatusBanner from '../feedback/StatusBanner.js';
import ReportDetail from './ReportDetail.js';
import PeopleReportSheet from './PeopleReportSheet.js';
import ServiceDetailSheet from './ServiceDetailSheet.js';
import MyLogSheet from './MyLogSheet.js';

function resetReportsListToFirstPage(personal = false) {
  setPersistentValue(`reports-page:${personal ? 'personal' : 'office'}:page`, 1);
}

function OfficeReportView({ user, entry, router }) {
  const [report, setReport] = useState(entry.report);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  async function save() {
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true);
    try {
      const saved = report.preview_token ? await saveOfficeReport(report.preview_token) : await saveExistingOfficeReport(report.report_id);
      resetReportsListToFirstPage();
      setViewedReport({ kind: 'office', report: saved, generatedBy: entry.generatedBy });
      setReport(saved);
      router.replace(`/reports/view?report=${encodeURIComponent(saved.report_id)}`);
      showActionSuccess({ title: 'Report saved', message: 'The Service Transaction Report was saved.' });
    } catch (failure) {
      // A failed response may follow a completed save. Check the report before submitting again.
      showActionFailure({ title: 'Unable to save report', err: failure, message: failureMessage(failure), retry: save });
    } finally { savingRef.current = false; setSaving(false); }
  }

  async function publish() {
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true);
    try {
      const published = report.preview_token ? await publishOfficePreview(report.preview_token) : await publishSavedSnapshot({ reportId: report.report_id, expectedSnapshotId: report.figures?.snapshot_id ?? null });
      resetReportsListToFirstPage();
      setViewedReport({ kind: 'office', report: published, generatedBy: entry.generatedBy });
      setReport(published);
      router.replace(`/reports/view?report=${encodeURIComponent(published.report_id)}`);
      showActionSuccess({ title: 'Report published', message: 'The Service Transaction Report was published.' });
    } catch (failure) {
      // An uncertain publication must be checked before another attempt.
      showActionFailure({ title: 'Unable to publish report', err: failure, message: failureMessage(failure), retry: publish });
    } finally { savingRef.current = false; setSaving(false); }
  }

  // "Open that version" (the superseded/correction banner) and "Correct with a new version" both hand this a
  // report to show next; this stays on the same page (/reports/view) instead of navigating again.
  async function onOpen(target) {
    setError('');
    try {
      const full = target.figures ? target : await getReport(target.report_id);
      setViewedReport({ kind: 'office', report: full, generatedBy: entry.generatedBy });
      setReport(full);
      if (full?.report_id) router.replace(`/reports/view?report=${encodeURIComponent(full.report_id)}`);
    } catch (failure) {
      setError(failureMessage(failure));
    }
  }

  return (
    <div className="space-y-4">
      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <ReportDetail
        key={report.report_id}
        report={report}
        role={user.role}
        generatedBy={entry.generatedBy}
        onOpen={onOpen}
        onSave={save}
        onPublish={() => notify.confirm({ ...CONFIRM.publish(), onConfirm: publish })}
        saving={saving}
        onCancel={() => { setViewedReport(null); router.push('/reports'); }}
      />
    </div>
  );
}

function PeopleReportView({ user, entry }) {
  const [report, setReport] = useState(entry.report);
  const [saved, setSaved] = useState(entry.persisted ?? null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmUpload, setConfirmUpload] = useState(false);
  const [uploading, setUploading] = useState(false);
  const { officeName, personName, generatedBy } = entry;
  // All offices (Super Admin): each person's office name comes from the Core office catalogue, for the Office column of
  // the sheet and of every download alike.
  const allOffices = peopleReportAllOffices(report);
  const [officeNames, setOfficeNames] = useState(null);
  useEffect(() => {
    if (!allOffices) return undefined;
    let live = true;
    getCachedOffices().then((items) => { if (live) setOfficeNames(new Map((items ?? []).map((o) => [String(o.office_id).toLowerCase(), o.office_name]))); }).catch(() => {});
    return () => { live = false; };
  }, [allOffices]);

  function download(kind) {
    downloadReportFile(personExport(report, { officeName, personName, generatedBy, status: saved?.status, officeNames }), kind).catch(() => setError('The report could not be downloaded. Please try again.'));
  }

  async function upload() {
    if (!saved || uploading) return;
    setUploading(true); setError('');
    try {
      const updated = await publishPersonalReport(saved.reportId);
      const next = { ...entry, report: updated.report, personName: updated.person_name ?? personName, persisted: { reportId: updated.report_id, status: updated.status, publishedAt: updated.published_at } };
      setReport(updated.report);
      setSaved(next.persisted);
      setViewedReport(next);
      resetReportsListToFirstPage(true);
      setConfirmUpload(false);
      showActionSuccess({ title: 'Report published', message: 'Your personal report is now uploaded.' });
    } catch (failure) {
      setConfirmUpload(false);
      // An uncertain publication must be checked before another attempt.
      showActionFailure({ title: 'Unable to publish report', err: failure, message: failureMessage(failure), retry: upload });
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-4">
      <ErrorBanner message={error} onDismiss={() => setError('')} />
      {notice ? <StatusBanner variant="success" message={notice} onDismiss={() => setNotice('')} dismissAriaLabel="Dismiss message" /> : null}
      <div className="flex flex-wrap items-center justify-end gap-3 print:hidden">
        <div className="flex flex-wrap gap-2">
          {saved?.status === 'DRAFT' && user.role === ROLES.OFFICE_STAFF ? <Button disabled={uploading} onClick={() => setConfirmUpload(true)} data-testid="personal-report-upload">Upload</Button> : null}
          <DownloadReportMenu testId="people-download-menu" onCsv={() => download('csv')} onXlsx={() => download('xlsx')} onDocx={() => download('docx')} />
        </div>
      </div>
      <PeopleReportSheet report={report} officeName={officeName} personName={personName} generatedBy={generatedBy} status={saved?.status} publishedAt={saved?.publishedAt} officeNames={officeNames} />
      <ConfirmDialog open={confirmUpload} title="Upload this personal report?" confirmLabel="Upload" busy={uploading} busyLabel="Uploading..." onConfirm={upload} onCancel={() => setConfirmUpload(false)}
        message="Uploading publishes this generated report. Its figures and period cannot be changed afterward." />
    </div>
  );
}

/** UAT-05: the service detail report is computed fresh each time and never stored, so there is nothing to
 * correct, publish or re-open a version of - only the sheet itself, with Back above it like the others. */
function ServiceDetailReportView({ entry }) {
  return (
    <div className="space-y-4">
      <ServiceDetailSheet report={entry.report} period={entry.period} generatedBy={entry.generatedBy} />
    </div>
  );
}

/** UAT-06: the caller's own transaction log is computed fresh each time and never stored, so only Back and the sheet itself are shown. */
function staffOfficeName(report, fallback) {
  return report?.header?.office_name === undefined ? fallback : report.header.office_name || 'Office name unavailable';
}

function MyLogReportView({ entry }) {
  const officeName = staffOfficeName(entry.report, entry.officeName);
  return (
    <div className="space-y-4">
      <MyLogSheet report={entry.report} officeName={officeName} status={entry.persisted?.status} publishedAt={entry.persisted?.publishedAt} />
    </div>
  );
}

/** An Office Staff member's Transaction Report preview. A generated preview stays ephemeral until Save as draft
 * or Publish; both calls are server-confirmed, and Publish re-checks the window server-side as its final guard. */
function StaffTransactionReportView({ entry, router, onPersisted }) {
  const [report, setReport] = useState(entry.report);
  const [saved, setSaved] = useState(entry.persisted ?? null);
  const [submissionWindow, setSubmissionWindow] = useState(null);
  const [windowLoading, setWindowLoading] = useState(() => Boolean(entry.report?.header?.office_id));
  const [downloadError, setDownloadError] = useState('');
  const [windowError, setWindowError] = useState('');
  const [conflictDraftId, setConflictDraftId] = useState('');
  const [conflictMessage, setConflictMessage] = useState('');
  const [action, setAction] = useState('');
  const actionRef = useRef(false);
  const [now, setNow] = useState(() => new Date());
  const officeId = report?.header?.office_id;
  const officeName = staffOfficeName(report, entry.officeName);
  const from = report?.header?.from;
  const to = report?.header?.to;

  useEffect(() => {
    if (!officeId) return undefined;
    let cancelled = false;
    getSubmissionWindow(officeId)
      .then((next) => { if (!cancelled) { setSubmissionWindow(next); setWindowLoading(false); } })
      .catch(() => { if (!cancelled) { setSubmissionWindow(null); setWindowError('The submission window could not be checked. Publishing is unavailable.'); setWindowLoading(false); } });
    return () => { cancelled = true; };
  }, [officeId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const windowStatus = submissionWindowStatus(submissionWindow, now);
  const scheduleError = !officeId ? 'The submission window could not be identified for this report.' : windowError;
  const alreadyPublished = saved?.status === 'PUBLISHED';
  const publishReason = alreadyPublished
    ? 'This Transaction Report has already been published.'
    : windowLoading ? 'Checking the submission window…'
      : scheduleError || windowStatus;
  const busy = action !== '';

  function updateEntry(nextSaved) {
    const nextReport = nextSaved.figures ?? nextSaved.report ?? report;
    const nextPersisted = { reportId: nextSaved.report_id, status: nextSaved.status, publishedAt: nextSaved.published_at };
    const next = { ...entry, kind: 'staff-transaction', report: nextReport, persisted: nextPersisted };
    setReport(nextReport);
    setSaved(nextPersisted);
    setViewedReport(next);
    // Saving turns an ephemeral preview into a list row; merely generating the preview never reaches here.
    resetReportsListToFirstPage(true);
    if (nextSaved.report_id) {
      onPersisted?.(`personal:${nextSaved.report_id}`, next);
      router.replace(`/reports/view?personal=${encodeURIComponent(nextSaved.report_id)}`);
    }
    return nextPersisted;
  }

  async function saveDraft() {
    if (actionRef.current || busy || alreadyPublished || !from || !to) return;
    actionRef.current = true;
    setAction('saving');
    setConflictDraftId('');
    setConflictMessage('');
    try {
      const next = saved ? await getPersonalReport(saved.reportId) : await createPersonalReport({ previewToken: report.preview_token });
      updateEntry(next);
      showActionSuccess(next.status === 'PUBLISHED' ? { title: 'Report published', message: 'This report has already been published.' } : { title: 'Report saved', message: 'Transaction Report saved as a draft.' });
    } catch (failure) {
      const message = failureMessage(failure);
      if (failure?.code === 'PERSONAL_REPORT_DRAFT_EXISTS' && failure?.details?.existing_report_id) {
        setConflictDraftId(failure.details.existing_report_id);
        setConflictMessage(message);
      }
      // The server keeps one draft per date range (DRAFT_EXISTS), so a second save cannot make a copy: Try again is safe.
      showActionFailure({ title: 'Unable to save draft', err: failure, message, retry: saveDraft });
    } finally {
      actionRef.current = false;
      setAction('');
    }
  }

  async function publish() {
    if (actionRef.current || busy || publishReason || !from || !to) return;
    actionRef.current = true;
    setAction('publishing');
    setConflictDraftId('');
    setConflictMessage('');
    try {
      let active = saved;
      if (!active) {
        const created = await createPersonalReport({ previewToken: report.preview_token });
        active = updateEntry(created);
      }
      const updated = await publishSavedSnapshot({ reportId: active.reportId, personal: true, expectedSnapshotId: report.snapshot_id ?? null });
      updateEntry(updated);
      showActionSuccess({ title: 'Report published', message: 'Transaction Report published.' });
    } catch (failure) {
      const message = failureMessage(failure);
      if (failure?.code === 'PERSONAL_REPORT_DRAFT_EXISTS' && failure?.details?.existing_report_id) {
        setConflictDraftId(failure.details.existing_report_id);
        setConflictMessage(message);
      }
      showActionFailure({ title: 'Unable to publish report', err: failure, message, retry: publish });
    } finally {
      actionRef.current = false;
      setAction('');
    }
  }

  function download(kind) {
    const data = transactionExport(report, { officeName, status: saved?.status, publishedAt: saved?.publishedAt });
    downloadReportFile(data, kind).catch(() => setDownloadError('The report could not be downloaded. Please try again.'));
  }

  return (
    <div className="space-y-4">
      <ErrorBanner message={downloadError} onDismiss={() => setDownloadError('')} />
      {conflictMessage ? (
        <div className="space-y-2 print:hidden" data-testid="transaction-report-draft-conflict">
          <ErrorBanner message={conflictMessage} onDismiss={() => { setConflictMessage(''); setConflictDraftId(''); }} />
          {conflictDraftId ? (
            <div className="flex justify-end">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => router.push(`/reports/view?personal=${encodeURIComponent(conflictDraftId)}`)}
                data-testid="transaction-report-open-existing-draft"
              >
                Open existing draft
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h1 className="title-page">Transaction Report</h1>
        <DownloadReportMenu testId="transaction-report-download-menu" disabled={busy} onCsv={() => download('csv')} onXlsx={() => download('xlsx')} onDocx={() => download('docx')} />
      </div>
      <MyLogSheet report={report} officeName={officeName} status={saved?.status} publishedAt={saved?.publishedAt} showActions={false} />
      <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
        <Button variant="secondary" onClick={() => router.push('/reports')} disabled={busy} data-testid="transaction-report-cancel">Cancel</Button>
        {!alreadyPublished ? <>
          <Button variant="save" onClick={saveDraft} loading={action === 'saving'} loadingLabel="Saving…" disabled={busy} data-testid="transaction-report-save-draft">Save as draft</Button>
          <span className="group relative inline-flex rounded-md focus-visible:outline-2"
            tabIndex={publishReason ? 0 : undefined} role={publishReason ? 'group' : undefined}
            aria-label={publishReason ? 'Publish, unavailable' : undefined}
            aria-describedby={publishReason ? 'publish-disabled-reason' : undefined}>
            <Button onClick={() => notify.confirm({ ...CONFIRM.publish(), onConfirm: publish })} loading={action === 'publishing'} loadingLabel="Publishing…" disabled={busy || Boolean(publishReason)} data-testid="transaction-report-publish">Publish</Button>
            {publishReason ? <span id="publish-disabled-reason" role="tooltip" data-testid="transaction-report-publish-status"
              className="invisible absolute bottom-full right-0 z-10 mb-2 w-56 rounded bg-slate-900 px-3 py-2 text-sm text-white group-hover:visible group-focus:visible">{publishReason}</span> : null}
          </span>
        </> : null}
      </div>
    </div>
  );
}

function findOfficeName(offices, officeId) {
  return offices.find((o) => String(o.office_id).toLowerCase() === String(officeId ?? '').toLowerCase())?.office_name ?? '';
}

function resolveViewTarget({ personalId, reportId, kindParam, fromParam, toParam }) {
  if (personalId) return { key: `personal:${personalId}`, type: 'personal', id: personalId };
  if (reportId) return { key: `report:${reportId}`, type: 'report', id: reportId };
  if (kindParam === 'transaction') {
    if (!fromParam || !toParam) return { key: 'invalid-transaction', type: 'invalid', error: 'This report link is missing a date range. Generate the report again from Reports.' };
    return { key: `tx:${fromParam}:${toParam}`, type: 'transaction', from: fromParam, to: toParam };
  }
  return null;
}

function matchesTarget(entry, target) {
  if (!entry || !target) return false;
  if (target.type === 'personal') return entry.persisted?.reportId === target.id;
  if (target.type === 'report') return entry.kind === 'office' && entry.report?.report_id === target.id;
  if (target.type === 'transaction') {
    return (entry.kind === 'staff-transaction' || entry.kind === 'my-log') && !entry.persisted &&
      entry.report?.header?.from === target.from && entry.report?.header?.to === target.to;
  }
  return false;
}

/** The dedicated report page (/reports/view): renders an in-memory handoff immediately and reloads saved
 * drafts/published reports by ID or rebuilds an unsaved Transaction Report preview from its date range on refresh. */
export default function ReportView({ user }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const personalId = searchParams.get('personal') ?? '';
  const reportId = searchParams.get('report') ?? '';
  const kindParam = searchParams.get('kind') ?? '';
  const fromParam = searchParams.get('from') ?? '';
  const toParam = searchParams.get('to') ?? '';
  const [memoryEntry] = useState(() => getViewedReport());
  const [remote, setRemote] = useState({ key: '', entry: null, error: '' });

  const target = useMemo(
    () => resolveViewTarget({ personalId, reportId, kindParam, fromParam, toParam }),
    [personalId, reportId, kindParam, fromParam, toParam],
  );
  const sameViewer = Boolean(user.id && memoryEntry?.ownerId === user.id && memoryEntry.role === user.role && memoryEntry.officeId === user.officeId);
  const matchedMemory = sameViewer && target?.type === 'transaction' && matchesTarget(memoryEntry, target) ? memoryEntry : null;
  const entry = target ? (matchedMemory ?? (remote.key === target.key ? remote.entry : null)) : memoryEntry;
  const needsFetch = Boolean(target && target.type !== 'invalid' && !matchedMemory);
  const loading = needsFetch && remote.key !== target.key;
  const loadError = target?.type === 'invalid' ? target.error : (needsFetch && remote.key === target.key ? remote.error : '');

  useEffect(() => {
    if (!needsFetch || !target) return undefined;
    let cancelled = false;
    async function load() {
      if (target.type === 'personal') {
        const [saved, offices] = await Promise.all([getPersonalReport(target.id), getCachedOffices().catch(() => [])]);
        const officeName = findOfficeName(offices, saved.office_id);
        if (saved.kind === 'person') {
          return {
            kind: 'person',
            report: saved.figures ?? saved.report,
            officeName,
            personName: saved.person_name ?? user.fullName,
            generatedBy: saved.person_name ?? user.fullName,
            persisted: { reportId: saved.report_id, status: saved.status, publishedAt: saved.published_at },
          };
        }
        return {
          kind: user.role === ROLES.OFFICE_STAFF ? 'staff-transaction' : 'my-log',
          report: saved.figures ?? saved.report,
          officeName,
          persisted: { reportId: saved.report_id, status: saved.status, publishedAt: saved.published_at },
        };
      }
      if (target.type === 'report') {
        const full = await getReport(target.id);
        return { kind: 'office', report: full, generatedBy: user.fullName };
      }
      const range = { from: target.from, to: target.to };
      const [report, offices] = await Promise.all([user.role === ROLES.OFFICE_STAFF ? previewStaffTransactions({ ...range, reportFormat: 'summary' }) : getMyLog(range), getCachedOffices().catch(() => [])]);
      return {
        kind: user.role === ROLES.OFFICE_STAFF ? 'staff-transaction' : 'my-log',
        report,
        officeName: findOfficeName(offices, report?.header?.office_id ?? user.officeId),
      };
    }

    load()
      .then((loaded) => {
        if (cancelled) return;
        setViewedReport(loaded);
        setRemote({ key: target.key, entry: loaded, error: '' });
      })
      .catch((failure) => {
        if (cancelled) return;
        setRemote({ key: target.key, entry: null, error: failureMessage(failure) });
      });
    return () => { cancelled = true; };
  }, [needsFetch, target, user.fullName, user.officeId, user.role]);

  if (loadError) return <ErrorBanner message={loadError} />;
  if (loading) return <p role="status" data-testid="report-loading">Loading report…</p>;

  const otherPreview = !target && (entry?.kind === 'office' || entry?.kind === 'staff-transaction') && !sameViewer;
  if (!entry || otherPreview || (user.role === ROLES.EXECUTIVE && (!target || entry.kind !== 'office' || entry.report?.status !== 'PUBLISHED'))) {
    return (
      <div className="card space-y-3 p-6 text-sm text-slate-600">
        <p>There is no report to show. Generate or open one from the Reports page.</p>
      </div>
    );
  }

  if (entry.kind === 'person') return <PeopleReportView user={user} entry={entry} router={router} />;
  if (entry.kind === 'service-detail') return <ServiceDetailReportView entry={entry} router={router} />;
  if (entry.kind === 'staff-transaction' && user.role === ROLES.OFFICE_STAFF) {
    const viewKey = entry.persisted?.reportId ?? `unsaved:${entry.report?.header?.from ?? ''}:${entry.report?.header?.to ?? ''}`;
    return <StaffTransactionReportView key={viewKey} entry={entry} router={router} onPersisted={(key, nextEntry) => setRemote({ key, entry: nextEntry, error: '' })} />;
  }
  if (entry.kind === 'staff-transaction') return <MyLogReportView entry={entry} router={router} />;
  if (entry.kind === 'my-log') return <MyLogReportView entry={entry} router={router} />;
  return <OfficeReportView key={entry.report?.report_id ?? 'preview'} user={user} entry={entry} router={router} />;
}
