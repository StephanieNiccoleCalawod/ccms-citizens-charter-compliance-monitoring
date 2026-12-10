'use client';

import { transactionReportTable } from 'ccms-shared/report-tables';
import { formatDateRange, formatDateTime } from '../../lib/ui/date-format.js';
import { myLogNotedByTitle, myLogPreparedByText, myLogResultCounts, myLogShowNotedBy } from '../../lib/ui/my-log.js';
import { useState } from 'react';
import DownloadReportMenu from './DownloadReportMenu.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import { downloadReportFile, transactionExport } from '../../lib/ui/report-download.js';
import ReportTable from './ReportTable.js';
import ReportPrintLayout from './ReportPrintLayout.js';
import TransactionFormatPreview from './TransactionFormatPreview.js';
import { includesTransactionDetails } from 'ccms-shared/report-formats';
import SignatureLines from './SignatureLines.js';

/**
 * UAT-06: my own transaction log sheet, shown on the dedicated report page (/reports/view) the same way the
 * other report sheets are. The generic view is an unsaved preview; when Office Staff use it through
 * StaffTransactionReportView, persistence actions live in that parent and this sheet stays printable-only. There
 * is no Correct or CSV button (CSV was not asked for this report; only the office report's and the service detail
 * report's CSV/export buttons exist). Rows are identified by transaction number only.
 */
export default function MyLogSheet({ report, officeName = '', showActions = true, status = null, publishedAt }) {
  const [error, setError] = useState('');
  const download = (kind) => downloadReportFile(transactionExport(report, { officeName, status, publishedAt }), kind).catch(() => setError('The report could not be downloaded. Please try again.'));
  const h = report.header;
  const totals = report.totals ?? {};
  const resultCounts = myLogResultCounts(report);
  const preparedByText = myLogPreparedByText(report);
  const notedByTitle = myLogNotedByTitle(report);

  return (
    <div className="space-y-4">
      <div className="print:hidden"><ErrorBanner message={error} onDismiss={() => setError('')} /></div>
      {showActions ? (
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <h1 className="title-page">Transaction Report</h1>
          <DownloadReportMenu testId="my-log-download-menu" onCsv={() => download('csv')} onXlsx={() => download('xlsx')} onDocx={() => download('docx')} />
        </div>
      ) : null}

      {includesTransactionDetails(report.report_format)
        ? <TransactionFormatPreview entry={{ source: 'staff', report, officeName, persisted: { status, publishedAt } }} />
        : <article className="report-print-area card space-y-4 p-6" data-testid="my-log-sheet">
        <ReportPrintLayout />
        <header className="border-b border-slate-200 pb-3">
          <h2 className="title-section">{h.title ?? 'Transaction Report'}</h2>
          {officeName ? <p className="text-sm font-semibold">{officeName}</p> : null}
        </header>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div><dt className="inline font-semibold">Period: </dt><dd className="inline">{formatDateRange(h.from, h.to)}</dd></div>
          <div><dt className="inline font-semibold">Date created: </dt><dd className="inline" data-testid="my-log-date-created">{formatDateTime(h.generated_at) || '—'}</dd></div>
        </dl>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4" data-testid="my-log-totals">
          <div><dt className="inline font-semibold">Transactions: </dt><dd className="inline">{totals.transactions ?? 0}</dd></div>
          <div><dt className="inline font-semibold">Completed: </dt><dd className="inline">{totals.completed ?? 0}</dd></div>
          <div><dt className="inline font-semibold">On time: </dt><dd className="inline">{resultCounts.on_time}</dd></div>
          <div><dt className="inline font-semibold">Early: </dt><dd className="inline">{resultCounts.early}</dd></div>
          <div><dt className="inline font-semibold">Late: </dt><dd className="inline">{resultCounts.late}</dd></div>
          <div><dt className="inline font-semibold">Cancelled: </dt><dd className="inline">{totals.cancelled ?? 0}</dd></div>
          <div><dt className="inline font-semibold">Still open: </dt><dd className="inline">{totals.open ?? 0}</dd></div>
        </dl>

        {status === 'DRAFT' ? <p className="font-semibold text-amber-800">Draft: this report has not been published.</p> : null}
        {/* The shared five-column table (ccms-shared/report-tables): the same in print, Word, CSV and Excel. */}
        <ReportTable table={transactionReportTable(report)} label="Transaction Report" testId="transaction-report-table" emptyText="No transactions in this period." />
        <p className="text-xs text-ink-muted">{report.basis}</p>

        <SignatureLines preparedByText={preparedByText} notedByTitle={notedByTitle} showNotedBy={myLogShowNotedBy(report)} />
      </article>}
    </div>
  );
}
