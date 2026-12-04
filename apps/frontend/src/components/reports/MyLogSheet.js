'use client';

import { formatDateRange, formatDateTime } from '../../lib/ui/date-format.js';
import { myLogNotedByTitle, myLogPreparedByText, myLogResultCounts, myLogRows, myLogShowNotedBy } from '../../lib/ui/my-log.js';
import { useState } from 'react';
import DownloadReportMenu from './DownloadReportMenu.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import { downloadReportFile, transactionExport } from '../../lib/ui/report-download.js';
import TableShell, { Table, Th } from '../ui/TableShell.js';
import SignatureLines from './SignatureLines.js';

/**
 * UAT-06: my own transaction log sheet, shown on the dedicated report page (/reports/view) the same way the
 * other report sheets are. The generic view is an unsaved preview; when Office Staff use it through
 * StaffTransactionReportView, persistence actions live in that parent and this sheet stays printable-only. There
 * is no Correct or CSV button (CSV was not asked for this report; only the office report's and the service detail
 * report's CSV/export buttons exist). Rows are identified by transaction number only.
 */
export default function MyLogSheet({ report, officeName = '', showActions = true, status = null }) {
  const [error, setError] = useState('');
  const download = (kind) => downloadReportFile(transactionExport(report, { officeName, status }), kind).catch(() => setError('The report could not be downloaded. Please try again.'));
  const h = report.header;
  const rows = myLogRows(report);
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

      <article className="report-print-area card space-y-4 p-6" data-testid="my-log-sheet">
        <header className="border-b border-slate-200 pb-3">
          <h2 className="title-section">{h.title ?? 'Transaction Report'}</h2>
          {officeName ? <p className="text-sm font-semibold">{officeName}</p> : null}
        </header>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div><dt className="inline font-semibold">Period: </dt><dd className="inline">{formatDateRange(h.from, h.to)}</dd></div>
          <div><dt className="inline font-semibold">Generated: </dt><dd className="inline">{formatDateTime(h.generated_at)}</dd></div>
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
        <TableShell className="transaction-report-grid">
          <Table
            label="Transaction Report"
            minWidth="44rem"
            head={<tr><Th>Transaction number</Th><Th>Service</Th><Th>Started</Th><Th>Ended</Th><Th align="right">Working time</Th><Th className="w-[12%]">Result</Th></tr>}
          >
            {rows.length === 0 ? (
              <tr className="tr-row"><td className="td" colSpan={6}>No transactions in this period.</td></tr>
            ) : rows.map((r) => (
              <tr key={r.tracking_no} className="tr-row">
                <td className="td td-id">{r.tracking_no}</td>
                <td className="td td-medium">{r.service_name}</td>
                <td className="td tabular-nums">{r.started}</td>
                <td className="td tabular-nums">{r.ended}</td>
                <td className="td text-right tabular-nums">{r.working_time}</td>
                <td className="td">{r.outcome}</td>
              </tr>
            ))}
          </Table>
        </TableShell>
        <p className="text-xs text-ink-muted">{report.basis}</p>

        <SignatureLines preparedByText={preparedByText} notedByTitle={notedByTitle} showNotedBy={myLogShowNotedBy(report)} />
      </article>
    </div>
  );
}
