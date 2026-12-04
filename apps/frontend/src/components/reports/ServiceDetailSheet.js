'use client';

import { useState } from 'react';
import CalculationInfo from '../analytics/CalculationInfo.js';
import { downloadServiceDetailCsv } from '../../lib/api/reports.js';
import { standardText } from '../../lib/api/catalogue.js';
import { formatDateRange, formatDateTime } from '../../lib/ui/date-format.js';
import { failureMessage } from '../../lib/ui/reports.js';
import { serviceDetailMonthlyRows, serviceDetailRows } from '../../lib/ui/service-detail-report.js';
import { downloadReportFile, serviceDetailExport } from '../../lib/ui/report-download.js';
import DownloadReportMenu from './DownloadReportMenu.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import TableShell, { Table, Th } from '../ui/TableShell.js';
import SignatureLines from './SignatureLines.js';

/**
 * UAT-05: the service detail report sheet, shown on the dedicated report page (/reports/view) the same way the
 * office report and the report-by-person sheets are. Rows are identified by the transaction number only - the
 * answer this is built from never carries a client name, e-mail or student number, and this never adds one.
 * Unlike the office report's CSV, this one carries no separate "Export reports to CSV" gate: the route is role-only
 * (Office Head, own office; Super Admin, any office - the same two roles that may generate this report at all),
 * so no LockedNotice/"Request access" case applies here.
 */
export default function ServiceDetailSheet({ report, period }) {
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const h = report.header;
  const rows = serviceDetailRows(report);
  const monthRows = serviceDetailMonthlyRows(report);
  const standardLabel = h.standard ? standardText(h.standard.days, h.standard.hours, h.standard.minutes) : '';
  const periodDisplay = h.period_label ? `${h.period_label} (${formatDateRange(h.from, h.to)})` : formatDateRange(h.from, h.to);

  async function downloadCsv() {
    setDownloading(true); setError('');
    try {
      const { blob, filename } = await downloadServiceDetailCsv({ officeId: h.office_id, serviceId: h.service_id, period, from: h.from, to: h.to });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setDownloading(false);
    }
  }

  async function downloadFormat(format) {
    setDownloading(true); setError('');
    try { await downloadReportFile(serviceDetailExport(report), format); }
    catch (failure) { setError(failureMessage(failure)); }
    finally { setDownloading(false); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h1 className="title-page">Service Detail Report</h1>
        <div className="flex flex-wrap gap-2">
          <DownloadReportMenu disabled={downloading} onCsv={downloadCsv} onXlsx={() => downloadFormat('xlsx')} onDocx={() => downloadFormat('docx')} testId="service-detail-download" />
        </div>
      </div>
      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <article className="report-print-area card space-y-4 p-6" data-testid="service-detail-sheet">
        <header className="border-b border-slate-200 pb-3">
          <h2 className="title-section">Service Detail Report</h2>
          <p className="text-sm font-semibold">{h.office_name ?? 'Office name unavailable'} &middot; {h.service_name ?? 'Service name unavailable'}</p>
        </header>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div><dt className="inline font-semibold">Period: </dt><dd className="inline">{periodDisplay}</dd></div>
          <div><dt className="inline font-semibold">Date generated: </dt><dd className="inline">{formatDateTime(h.generated_at)}</dd></div>
          {standardLabel ? <div><dt className="inline font-semibold">Processing standard: </dt><dd className="inline">{standardLabel}</dd></div> : null}
        </dl>
        <p className="text-xs text-ink-muted">{h.time_basis}</p>

        <div className="flex items-center gap-2">
          <h3 className="title-card">Transactions</h3>
          <CalculationInfo calculation={report.calculations?.transactions ?? null} subject="this list of transactions" testId="service-detail-transactions-calc" />
        </div>
        <TableShell>
          <Table
            label="Transactions"
            minWidth="40rem"
            head={<tr><Th>Transaction number</Th><Th>Time in</Th><Th>Time out</Th><Th align="right">Working time</Th><Th>Result</Th></tr>}
          >
            {rows.length === 0 ? (
              <tr className="tr-row"><td className="td" colSpan={5}>No completed transactions in this period.</td></tr>
            ) : rows.map((r) => (
              <tr key={r.tracking_no} className="tr-row">
                <td className="td td-id">{r.tracking_no}</td>
                <td className="td tabular-nums">{formatDateTime(r.started_at)}</td>
                <td className="td tabular-nums">{formatDateTime(r.ended_at)}</td>
                <td className="td text-right tabular-nums">{r.duration}</td>
                <td className="td">{r.result_label}</td>
              </tr>
            ))}
          </Table>
        </TableShell>

        <div className="flex items-center gap-2">
          <h3 className="title-card">Monthly average</h3>
          <CalculationInfo calculation={report.calculations?.monthly ?? null} subject="the monthly average" testId="service-detail-monthly-calc" />
          <CalculationInfo calculation={report.calculations?.overall ?? null} subject="the overall average" testId="service-detail-overall-calc" />
        </div>
        <TableShell>
          <Table
            label="Monthly average"
            minWidth="36rem"
            head={<tr><Th>Month</Th><Th align="right">Transactions</Th><Th align="right">On time</Th><Th align="right">Early</Th><Th align="right">Late</Th><Th align="right">Average</Th></tr>}
          >
            {monthRows.map((m) => (
              <tr key={m.label} className={m.isOverall ? 'tr-summary font-bold' : 'tr-row'}>
                <td className={`td ${m.isOverall ? 'font-bold' : 'td-primary'}`}>{m.label}</td>
                <td className="td text-right tabular-nums">{m.transactions}</td>
                <td className="td text-right tabular-nums">{m.onTime}</td>
                <td className="td text-right tabular-nums">{m.early}</td>
                <td className="td text-right tabular-nums">{m.late}</td>
                <td className="td text-right tabular-nums">{m.average}</td>
              </tr>
            ))}
          </Table>
        </TableShell>
        <p className="text-xs text-ink-muted">Rows are identified by the transaction number only; no client name, e-mail or student number is shown.</p>

        <SignatureLines />
      </article>
    </div>
  );
}
