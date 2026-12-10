'use client';

import { useRef, useState } from 'react';
import { ROLES } from 'ccms-shared/roles';
import { downloadOfficePreview, downloadReportCsv, downloadReportDocx, downloadReportXlsx } from '../../lib/api/reports.js';
import { OFFICE_REPORT_NOTES, officeReportScope, officeReportTable } from 'ccms-shared/report-tables';
import { formatDateTime } from '../../lib/ui/date-format.js';
import {
  canManageReports, failureMessage, periodSentence, publishedByText, reportActions, reportStatusLabel, versionBanner, versionText,
} from '../../lib/ui/reports.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import Button from '../ui/Button.js';
import DownloadReportMenu from './DownloadReportMenu.js';
import StatusBadge from '../ui/StatusBadge.js';
import StatusBanner from '../feedback/StatusBanner.js';
import ReportTable from './ReportTable.js';
import RatingsSection from '../ratings/RatingsSection.js';
import LockedNotice from '../access/LockedNotice.js';
import { canRequestAccess } from '../../lib/ui/access.js';
import TransactionFormatPreview from './TransactionFormatPreview.js';
import { includesTransactionDetails, reportFormatLabel } from 'ccms-shared/report-formats';
import ReportPrintLayout from './ReportPrintLayout.js';
import SignatureLines from './SignatureLines.js';

/** The one figures table (ccms-shared/report-tables): the same seven columns, rows, values and total on the screen, the
 * printed page and the Word file. Cancelled, open, registry and queue-wait figures stay in the CSV and Excel downloads. */
function FiguresTable({ report }) {
  return <ReportTable table={officeReportTable(report)} label="Report figures" testId="report-figures" leftAlignHeadings />;
}

/** The report's notes, on the screen only (inside a <details>). The printed page shows no notes; the Word file still lists them. */
function ReportNotesList({ report }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {OFFICE_REPORT_NOTES.map((note) => <li key={note}>{note}</li>)}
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
  const busyRef = useRef(false); // set synchronously, so a double confirm cannot send two requests
  const actions = reportActions(report, role);
  const banner = versionBanner(report);
  const manage = canManageReports(role);
  const alternate = includesTransactionDetails(report.figures?.report_format);
  const itemized = alternate && Array.isArray(report.figures.detail_records);
  const ratings = alternate ? report.figures?.ratings ?? null : report.figures?.ratings;
  const editable = manage && ['PREVIEW', 'SAVED', 'DRAFT'].includes(report.status);

  async function run(kind, task, done) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind); setError(''); setLocked(false);
    try { const result = await task(); done(result); } catch (failure) { setError(failureMessage(failure)); setLocked(EXPORT_KINDS.has(kind) && failure?.status === 403); } finally { busyRef.current = false; setBusy(''); }
  }
  const doCsv = () => run('csv', () => report.preview_token ? downloadOfficePreview(report.preview_token, 'csv') : downloadReportCsv(report.report_id), saveBlob);
  const doXlsx = () => run('xlsx', () => report.preview_token ? downloadOfficePreview(report.preview_token, 'xlsx') : downloadReportXlsx(report.report_id), saveBlob);
  const doDocx = () => run('docx', () => report.preview_token ? downloadOfficePreview(report.preview_token, 'docx') : downloadReportDocx(report.report_id), saveBlob);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-3 print:hidden">
        <div className="flex flex-wrap gap-2">
          {editable ? <Button variant="secondary" disabled={Boolean(busy) || saving} onClick={onCancel} data-testid="report-cancel">Cancel</Button> : null}
          {role === ROLES.OFFICE_HEAD && report.status === 'PREVIEW' && <Button variant="save" disabled={Boolean(busy) || saving} onClick={onSave} data-testid="report-save">Save</Button>}
          {editable ? <Button variant={role === ROLES.OFFICE_HEAD ? 'primary' : 'save'} disabled={Boolean(busy) || saving} loading={saving} onClick={role === ROLES.OFFICE_HEAD ? onPublish : onSave} data-testid={role === ROLES.OFFICE_HEAD ? 'report-publish' : 'report-save'}>{role === ROLES.OFFICE_HEAD ? 'Publish' : 'Save'}</Button> : null}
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

      {manage && report.supersedes_report_id && banner?.kind !== 'correction' && (
        <button type="button" className="btn-link print:hidden" onClick={() => onOpen({ report_id: report.supersedes_report_id })}>Open previous version</button>
      )}
      {itemized ? <TransactionFormatPreview entry={{ source: 'office', report }} /> : <>
      <header className="card space-y-3 p-4 sm:p-6 print:hidden" data-testid="report-page-header">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="title-page">Office Accomplishment Report</h1>
            <p className="mt-0.5 text-base font-semibold text-ink">{officeReportScope(report)}</p>
          </div>
          <StatusBadge variant={report.status} data-testid="report-status-badge">{reportStatusLabel(report)}</StatusBadge>
        </div>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="inline font-semibold">Period: </dt><dd className="inline">{periodSentence(report)}</dd></div>
          <div><dt className="inline font-semibold">Version: </dt><dd className="inline">{versionText(report).replace('Version ', '')}</dd></div>
          <div><dt className="inline font-semibold">Date created: </dt><dd className="inline" data-testid="report-date-created">{formatDateTime(report.generated_at) || '—'}</dd></div>
          {report.published_at ? <div><dt className="inline font-semibold">Published: </dt><dd className="inline" data-testid="report-published-by">{role !== ROLES.OFFICE_STAFF ? publishedByText(report) : formatDateTime(report.published_at)}</dd></div> : null}
        </dl>
        <p className="text-sm">{reportFormatLabel(report.figures?.report_format)}{alternate && !itemized && ' · Service performance summary only'}</p>
        {report.private_copy
          ? <p className="font-semibold text-amber-800" data-testid="report-private-copy">Your private copy: only you can see it. It is not an official report and is never published.</p>
          : report.status === 'DRAFT' ? <p className="font-semibold text-amber-800">Draft: the figures are not official until the report is published.</p> : null}
        {report.supersede_reason ? <p><span className="font-semibold">Reason for this version: </span>{report.supersede_reason}</p> : null}
      </header>

      <div className="card space-y-4 p-4 sm:p-6 print:hidden" data-testid="report-onscreen-body">
        <FiguresTable report={report} />
        <RatingsSection snapshot={ratings} officeId={report.office_id} serviceId={report.service_id} from={report.from} to={report.to} />
        <details className="rounded-lg border border-line bg-surface-muted p-3 text-sm text-ink-muted" data-testid="report-notes">
          <summary className="cursor-pointer font-semibold text-ink">Report notes</summary>
          <div className="mt-2"><ReportNotesList report={report} /></div>
        </details>
      </div>

      {/* The official printed document: shown only in Print / Save as PDF (see .report-print-area and @page report in globals.css). */}
      <article className="report-print-area hidden card space-y-4 p-6 print:block" data-testid="report-sheet">
        <ReportPrintLayout />
        <header className="border-b border-slate-200 pb-3">
          <h2 className="title-section">Office Accomplishment Report</h2>
          <p className="text-sm font-semibold">{officeReportScope(report)}</p>
          {alternate && <p className="text-sm">Service performance summary only</p>}
        </header>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div><dt className="inline font-semibold">Period: </dt><dd className="inline">{periodSentence(report)}</dd></div>
          <div><dt className="inline font-semibold">Version: </dt><dd className="inline">{versionText(report).replace('Version ', '')} ({reportStatusLabel(report)})</dd></div>
          <div><dt className="inline font-semibold">Date created: </dt><dd className="inline" data-testid="report-sheet-date-created">{formatDateTime(report.generated_at) || '—'}</dd></div>
          {report.published_at ? <div><dt className="inline font-semibold">Published: </dt><dd className="inline">{role !== ROLES.OFFICE_STAFF ? publishedByText(report) : formatDateTime(report.published_at)}</dd></div> : null}
          {report.status === 'DRAFT' ? <div className="sm:col-span-2 font-semibold text-amber-800">Draft: the figures are not official until the report is published.</div> : null}
          {report.supersede_reason ? <div className="sm:col-span-2"><dt className="inline font-semibold">Reason for this version: </dt><dd className="inline">{report.supersede_reason}</dd></div> : null}
        </dl>
        <FiguresTable report={report} />
        {/* One Service rating line directly under the table; the printed page carries no notes list (they stay on screen under "Report notes"). */}
        <RatingsSection snapshot={ratings} officeId={report.office_id} serviceId={report.service_id} from={report.from} to={report.to} compact />
        <SignatureLines allOffices={report.office_id === null} />
      </article>
      </>}

    </div>
  );
}
