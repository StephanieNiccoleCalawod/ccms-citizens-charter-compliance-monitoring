'use client';

import { useRef, useState } from 'react';
import { ROLES } from 'ccms-shared/roles';
import { downloadOfficePreview, downloadReportCsv, downloadReportDocx, downloadReportXlsx, startNewVersion } from '../../lib/api/reports.js';
import { formatDateTime } from '../../lib/ui/date-format.js';
import {
  REASON_MAX, STATUS_LABEL, canManageReports, failureMessage, figureRows, periodSentence, publishedByText, reasonError, reportActions, reportScopeLabel, versionBanner, versionText,
} from '../../lib/ui/reports.js';
import ConfirmDialog from '../dialogs/ConfirmDialog.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import { FieldError, RequiredMark } from '../forms/Field.js';
import Button from '../ui/Button.js';
import DownloadReportMenu from './DownloadReportMenu.js';
import StatusBadge from '../ui/StatusBadge.js';
import StatusBanner from '../feedback/StatusBanner.js';
import TableShell, { Table, Th } from '../ui/TableShell.js';
import RatingsSection from '../ratings/RatingsSection.js';
import LockedNotice from '../access/LockedNotice.js';
import { canRequestAccess } from '../../lib/ui/access.js';
import SignatureLines from './SignatureLines.js';

/** The one figures table, reused as-is for the on-screen view and the printed document - same rows, same totals, one calculation. */
function FiguresTable({ report, printable = false }) {
  const rows = figureRows(report);
  const heads = printable ? ['Received', 'On time', 'Late', 'On-time rate', 'Finished early'] : ['Received', 'On time', 'Late', 'Late (auto-closed)', 'On-time rate', 'Cancelled', 'Auto-closed (unclaimed)', 'Open now', 'Not in student registry', 'Queue wait'];
  return (
    <div data-testid="report-figures">
      <TableShell>
        <Table label="Report figures" minWidth="56rem" head={<tr><Th>Service</Th>{heads.map((h) => <Th key={h} align="right">{h}</Th>)}</tr>}>
          {rows.map((r) => (
            <tr key={r.key} className={r.total ? 'tr-summary font-bold' : 'tr-row'}>
              <td className={`td ${r.total ? 'font-bold' : 'td-primary'}`}>{r.label}</td>
              {(printable ? [r.received, r.onTime, r.late, r.rate, r.early] : [r.received, r.onTime, r.late, r.closedAutomatically, r.rate, r.cancelled, r.autoClosed, r.pending, r.notInRegistry, r.queueWait]).map((v, i) => <td key={i} className={`td text-right tabular-nums${!r.total && i === 4 ? ' font-semibold' : ''}`}>{v}</td>)}
            </tr>
          ))}
        </Table>
      </TableShell>
    </div>
  );
}

/** The report's methodology notes: the same text, whether the caller wraps it in a collapsible <details> (on screen) or shows it plainly (the printed document, which has no way to expand a closed disclosure). */
function ReportNotesList({ report }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      <li>Received counts transactions by start date; On time and Late count completed transactions by end date.</li>
      <li>Late (auto-closed): transactions closed automatically after exceeding the standard; these are included in Late.</li>
      <li>Auto-closed (unclaimed): open transactions closed automatically without completion.</li>
      <li>Open now: transactions still in progress or on hold when the report was generated. Not in student registry: client references not matched in the student registry.</li>
      <li>Queue wait: minutes from taking a queue ticket to the start of the transaction, for transactions started with a ticket. It is not part of compliance.</li>
      {report.figures?.basis ? <li>{report.figures.basis}</li> : null}
    </ul>
  );
}

const EXPORT_KINDS = new Set(['csv', 'xlsx', 'docx']);

function saveBlob({ blob, filename }) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The office report sheet (CC029 / CC030 / CC031), shown on the dedicated report page (/reports/view) whether
 * the report was just generated or opened from the reports list. */
export default function ReportDetail({ report, role, onOpen, onSave, onPublish, onCancel, saving = false }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false); // the CSV download was refused for lack of access (S8-52)
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(null); // 'publish' | 'correct'
  const [reason, setReason] = useState('');
  const [reasonProblem, setReasonProblem] = useState('');
  const busyRef = useRef(false); // set synchronously, so a double confirm cannot send two requests
  const actions = reportActions(report, role);
  const banner = versionBanner(report);
  const manage = canManageReports(role);

  async function run(kind, task, done) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind); setError(''); setLocked(false);
    try { const result = await task(); setConfirm(null); done(result); } catch (failure) { setError(failureMessage(failure)); setLocked(EXPORT_KINDS.has(kind) && failure?.status === 403); setConfirm(null); } finally { busyRef.current = false; setBusy(''); }
  }
  const doCorrect = () => {
    const problem = reasonError(reason);
    setReasonProblem(problem);
    if (problem) return;
    run('correct', () => startNewVersion(report.report_id, reason.trim()), (r) => { setReason(''); onOpen(r); });
  };
  const doCsv = () => run('csv', () => report.preview_token ? downloadOfficePreview(report.preview_token, 'csv') : downloadReportCsv(report.report_id), saveBlob);
  const doXlsx = () => run('xlsx', () => report.preview_token ? downloadOfficePreview(report.preview_token, 'xlsx') : downloadReportXlsx(report.report_id), saveBlob);
  const doDocx = () => run('docx', () => report.preview_token ? downloadOfficePreview(report.preview_token, 'docx') : downloadReportDocx(report.report_id), saveBlob);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-3 print:hidden">
        <div className="flex flex-wrap gap-2">
          {manage && ['PREVIEW', 'SAVED', 'DRAFT'].includes(report.status) ? <Button variant="secondary" disabled={Boolean(busy) || saving} onClick={onCancel} data-testid="report-cancel">Cancel</Button> : null}
          {manage && ['PREVIEW', 'SAVED', 'DRAFT'].includes(report.status) ? <Button disabled={Boolean(busy) || saving} loading={saving} onClick={role === ROLES.OFFICE_HEAD ? onPublish : onSave} data-testid={role === ROLES.OFFICE_HEAD ? 'report-publish' : 'report-save'}>{role === ROLES.OFFICE_HEAD ? 'Publish' : 'Save'}</Button> : null}
          {actions.correct ? <Button variant="secondary" disabled={Boolean(busy)} onClick={() => { setReasonProblem(''); setConfirm('correct'); }} data-testid="report-correct">Correct with a new version</Button> : null}
          <DownloadReportMenu onCsv={actions.csv ? doCsv : null} onXlsx={actions.xlsx ? doXlsx : null} onDocx={actions.docx ? doDocx : null} onPrint={actions.print ? () => window.print() : null} disabled={Boolean(busy) || saving} />
        </div>
      </div>
      {locked && canRequestAccess(role)
        ? <LockedNotice permissionKey="EXPORT_CSV" role={role} message="You don’t have access to download CSV yet." />
        : <ErrorBanner message={error} onDismiss={() => setError('')} />}
      {notice ? <StatusBanner variant="success" message={notice} onDismiss={() => setNotice('')} dismissAriaLabel="Dismiss message" /> : null}
      {banner ? (
        <div className="card flex flex-wrap items-center justify-between gap-2 border-amber-300 bg-amber-50 p-3 text-sm print:hidden" role="status" data-testid="report-version-banner">
          <span>{banner.text}</span>
          {banner.targetId ? <button type="button" className="btn-link" onClick={() => onOpen({ report_id: banner.targetId })}>Open that version</button> : null}
        </div>
      ) : null}

      {/* On-screen view: a clean app page focused on the data, not the formal document. */}
      <header className="card space-y-3 p-4 sm:p-6 print:hidden" data-testid="report-page-header">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="title-page">Office Accomplishment Report</h1>
            <p className="mt-0.5 text-base font-semibold text-ink">{reportScopeLabel(report)}</p>
          </div>
          <StatusBadge variant={report.status} data-testid="report-status-badge">{report.status === 'PREVIEW' ? 'Unsaved preview' : (STATUS_LABEL[report.status] ?? report.status)}</StatusBadge>
        </div>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="inline font-semibold">Period: </dt><dd className="inline">{periodSentence(report)}</dd></div>
          <div><dt className="inline font-semibold">Version: </dt><dd className="inline">{versionText(report).replace('Version ', '')}</dd></div>
          <div><dt className="inline font-semibold">Generated: </dt><dd className="inline">{formatDateTime(report.generated_at)}</dd></div>
          {report.published_at ? <div><dt className="inline font-semibold">Published: </dt><dd className="inline" data-testid="report-published-by">{role !== ROLES.OFFICE_STAFF ? publishedByText(report) : formatDateTime(report.published_at)}</dd></div> : null}
        </dl>
        {report.status === 'DRAFT' ? <p className="font-semibold text-amber-800">Draft: the figures are not official until the report is published.</p> : null}
        {report.supersede_reason ? <p><span className="font-semibold">Reason for this version: </span>{report.supersede_reason}</p> : null}
      </header>

      <div className="card space-y-4 p-4 sm:p-6 print:hidden" data-testid="report-onscreen-body">
        <FiguresTable report={report} />
        <RatingsSection officeId={report.office_id} from={report.period_from} to={report.period_to} />
        <details className="rounded-lg border border-line bg-surface-muted p-3 text-sm text-ink-muted" data-testid="report-notes">
          <summary className="cursor-pointer font-semibold text-ink">Report notes</summary>
          <div className="mt-2"><ReportNotesList report={report} /></div>
        </details>
      </div>

      {/* The official printed document: shown only in Print / Save as PDF (see .report-print-area and @page report in globals.css). */}
      <article className="report-print-area hidden card space-y-4 p-6 print:block" data-testid="report-sheet">
        <header className="border-b border-slate-200 pb-3">
          <h2 className="title-section">Office Accomplishment Report</h2>
          <p className="text-sm font-semibold">{reportScopeLabel(report)}</p>
        </header>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div><dt className="inline font-semibold">Period: </dt><dd className="inline">{periodSentence(report)}</dd></div>
          <div><dt className="inline font-semibold">Version: </dt><dd className="inline">{versionText(report).replace('Version ', '')} ({STATUS_LABEL[report.status] ?? report.status})</dd></div>
          <div><dt className="inline font-semibold">Generated: </dt><dd className="inline">{formatDateTime(report.generated_at)}</dd></div>
          {report.published_at ? <div><dt className="inline font-semibold">Published: </dt><dd className="inline">{role !== ROLES.OFFICE_STAFF ? publishedByText(report) : formatDateTime(report.published_at)}</dd></div> : null}
          {report.status === 'DRAFT' ? <div className="sm:col-span-2 font-semibold text-amber-800">Draft: the figures are not official until the report is published.</div> : null}
          {report.supersede_reason ? <div className="sm:col-span-2"><dt className="inline font-semibold">Reason for this version: </dt><dd className="inline">{report.supersede_reason}</dd></div> : null}
        </dl>
        <FiguresTable report={report} printable />
        <RatingsSection officeId={report.office_id} from={report.period_from} to={report.period_to} />
        <div className="text-xs text-ink-muted"><ReportNotesList report={report} /></div>
        <SignatureLines allOffices={report.office_id === null} />
      </article>

      <ConfirmDialog open={confirm === 'correct'} title="Correct with a new version" confirmLabel="Start new version" busy={busy === 'correct'} busyLabel="Starting…" onConfirm={doCorrect} onCancel={() => setConfirm(null)}
        message="This starts a draft with fresh figures. The published version stays official until you publish the new one.">
        <label htmlFor="report-reason" className="label mt-3">Reason for the correction<RequiredMark /></label>
        <textarea id="report-reason" className="input" aria-required="true" rows={3} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={Boolean(reasonProblem)} aria-describedby={reasonProblem ? 'report-reason-error' : undefined} />
        <FieldError id="report-reason-error">{reasonProblem}</FieldError>
      </ConfirmDialog>
    </div>
  );
}
