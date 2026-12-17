'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import DownloadReportMenu from '../reports/DownloadReportMenu.js';
import ReportTable from '../reports/ReportTable.js';
import { EXPORT_LABEL, csvFile, exportAvailability, freezeSnapshot, printSheet } from '../../lib/ui/dashboard-export.js';

function saveFile({ name, type, content }) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * DEF-15: Export on the Super Admin, Executive and Office Head dashboards (hidden for Office Staff). Both formats take
 * a frozen copy of the overview on screen at the moment of the click, so the 60-second refresh never changes a file or
 * a print in progress. Export stays disabled while the screen still shows the previous filter's figures.
 */
export default function DashboardExportMenu({ role, overview, requestKey, names = {}, scopeLabel = '', visualHref = null }) {
  const availability = exportAvailability({ role, overview, requestKey });
  const router = useRouter();
  const [sheet, setSheet] = useState(null);

  useEffect(() => {
    if (!sheet) return undefined;
    const previousTitle = document.title;
    document.title = sheet.documentTitle; // the browser's Save as PDF suggests this as the file name
    const finish = () => setSheet(null);
    window.addEventListener('afterprint', finish, { once: true });
    const frame = window.requestAnimationFrame(() => window.print());
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('afterprint', finish);
      document.title = previousTitle;
    };
  }, [sheet]);

  if (!availability.show) return null;

  const exportCsv = () => {
    const snapshot = freezeSnapshot(overview);
    if (snapshot) saveFile(csvFile(snapshot));
  };
  const exportPrint = () => {
    const snapshot = freezeSnapshot(overview);
    if (snapshot) setSheet(printSheet(snapshot, { ...names, scopeLabel }));
  };

  // The sheet sits beside the menu, not inside its print:hidden wrapper, so it can show when printing.
  return (
    <>
    {/* The reason sits under the button, out of the flow, so it appearing during a refresh never moves the toolbar. */}
    <div className="relative flex items-center print:hidden" data-testid="dashboard-export">
      {availability.reason ? <span className="absolute right-0 top-full z-10 mt-1 w-max max-w-[16rem] text-right text-[11px] leading-snug text-ink-muted" data-testid="dashboard-export-reason">{availability.reason}</span> : null}
      <DownloadReportMenu
        label={EXPORT_LABEL}
        testId="dashboard-export-menu"
        disabled={!availability.enabled}
        title={availability.reason || undefined}
        onCsv={exportCsv}
        onPrint={exportPrint}
        // REV-01: the same filters, drawn as the Dashboard's charts on a print-ready page (Print / Save as PDF there).
        onVisual={visualHref ? () => router.push(visualHref) : undefined}
      />
    </div>
    {sheet ? <DashboardExportSheet sheet={sheet} /> : null}
    </>
  );
}

const COLUMNS = [
  { key: 'office', heading: 'Office', width: 22 },
  { key: 'service', heading: 'Service', width: 24 },
  { key: 'period', heading: 'Period', width: 14 },
  { key: 'metric', heading: 'Metric', width: 26 },
  { key: 'value', heading: 'Value', width: 14, align: 'right' },
];

function DashboardExportSheet({ sheet }) {
  return (
    <article className="report-print-area hidden space-y-4 p-6 print:block" data-testid="dashboard-export-sheet">
      <header className="space-y-1">
        <h1 className="text-lg font-bold">{sheet.title}</h1>
        <dl className="text-sm">
          {sheet.facts.map(([label, value]) => (
            <div key={label}><dt className="inline font-semibold">{label}: </dt><dd className="inline">{value || '—'}</dd></div>
          ))}
        </dl>
      </header>
      {sheet.sections.map((section) => (
        <section key={section.title} className="space-y-2" data-testid="dashboard-export-section">
          <h2 className="font-bold">{section.title}</h2>
          <ReportTable table={{ columns: COLUMNS, rows: section.rows.map((row) => ({ key: row.source, cells: [row.office, row.service, row.period, row.metric, row.value] })) }} label={section.title} testId="dashboard-export-table" minWidth="0" />
        </section>
      ))}
      {sheet.notes.map((note) => <p key={note} className="text-xs">{note}</p>)}
    </article>
  );
}
