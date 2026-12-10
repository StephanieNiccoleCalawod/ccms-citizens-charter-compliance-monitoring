'use client';

import { flushSync } from 'react-dom';
import { useEffect, useState } from 'react';
import { reportFormatLabel } from 'ccms-shared/report-formats';
import { MISSING, officeDetailTable, officeReportScope, officeReportTable, performanceSummary, staffDetailTable, staffServiceSummaryTable } from 'ccms-shared/report-tables';
import { formatDateRange, formatDateTime } from '../../lib/ui/date-format.js';
import { myLogNotedByTitle, myLogPreparedByText, myLogShowNotedBy } from '../../lib/ui/my-log.js';
import { periodSentence, publishedByText, reportStatusLabel } from '../../lib/ui/reports.js';
import Pager from '../navigation/Pager.js';
import RatingsSection from '../ratings/RatingsSection.js';
import StatusBadge from '../ui/StatusBadge.js';
import ReportPrintLayout from './ReportPrintLayout.js';
import ReportTable from './ReportTable.js';
import SignatureLines from './SignatureLines.js';

export default function TransactionFormatPreview({ entry }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  const { report } = entry;
  const office = entry.source === 'office';
  const header = office ? report : report.header;
  const format = office ? report.figures.report_format : report.report_format;
  const combined = format === 'combined';
  const status = (office ? report.status : entry.persisted?.status) ?? 'PREVIEW';
  const detail = (office ? officeDetailTable : staffDetailTable)(report, { groupByService: combined, ...(printing ? {} : { page, pageSize }) });
  const signatures = office ? { allOffices: report.office_id === null } : {
    preparedByText: myLogPreparedByText(report), notedByTitle: myLogNotedByTitle(report), showNotedBy: myLogShowNotedBy(report),
  };

  return (
    <article className="report-print-area min-w-0 space-y-4" data-testid="transaction-format-preview">
      <ReportPrintLayout landscape />
      <header className="card space-y-3 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1 className="title-page">{office ? 'Office Accomplishment Report' : 'Transaction Report'}</h1>
            <p className="text-base font-semibold">{office ? officeReportScope(report) : entry.officeName || 'Office name unavailable'}</p>
          </div>
          <StatusBadge variant={status}>{reportStatusLabel(office ? report : { status })}</StatusBadge>
        </div>
        <dl className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div><dt className="font-semibold">Report Format</dt><dd>{reportFormatLabel(format)}</dd></div>
          <div><dt className="font-semibold">Period</dt><dd>{office ? periodSentence(report) : formatDateRange(header.from, header.to)}</dd></div>
          {office && <div><dt className="font-semibold">Version</dt><dd>{report.private_copy ? MISSING : report.version ?? MISSING}</dd></div>}
          {(report.published_at || entry.persisted?.publishedAt) && <div><dt className="font-semibold">Published</dt><dd>{office ? publishedByText(report) : formatDateTime(entry.persisted.publishedAt)}</dd></div>}
          <div><dt className="font-semibold">Date created</dt><dd>{formatDateTime(header.generated_at) || MISSING}</dd></div>
        </dl>
        {office && report.private_copy && <p className="text-sm font-semibold">Private copy</p>}
        {office && report.supersede_reason && <p className="text-sm">Reason for this version: {report.supersede_reason}</p>}
      </header>
      {combined && (
        <section className="card space-y-4 p-4 sm:p-6">
          <h2 className="title-section">Service Performance Summary</h2>
          <ReportTable label="Service Performance Summary" table={office ? officeReportTable(report) : staffServiceSummaryTable(report)} leftAlignHeadings />
          {office && <RatingsSection officeId={report.office_id} serviceId={report.service_id} from={report.from} to={report.to} snapshot={report.figures.ratings ?? null} />}
        </section>
      )}
      <section className="card min-w-0 space-y-4 p-4 sm:p-6">
        <h2 className="title-section">Detailed Transaction Records</h2>
        <ReportTable label="Detailed Transaction Records" table={detail} minWidth="72rem" leftAlignHeadings emptyText="No transactions in this period." />
        {detail.totalRecords > 0 && <div className="print:hidden"><Pager page={page} pageSize={pageSize} total={detail.totalRecords} onPage={setPage}
          onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} /></div>}
        <div className="space-y-4 print:break-inside-avoid">
          <h3 className="font-semibold">Performance summary</h3>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {performanceSummary(report, office).map(([label, value]) => <div key={label}><dt className="text-ink-muted">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}
          </dl>
          <p className="text-xs text-ink-muted">{office ? report.figures.basis : report.basis}</p>
          <SignatureLines {...signatures} />
        </div>
      </section>
    </article>
  );
}
