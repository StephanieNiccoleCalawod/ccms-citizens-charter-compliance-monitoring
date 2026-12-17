'use client';

import RowActionMenu from '../ui/RowActionMenu.js';

// onVisual (REV-01): the Dashboard's charts as a print-ready visual report; listed first when given.
export default function DownloadReportMenu({ onCsv, onXlsx, onDocx, onPrint = () => window.print(), onVisual, disabled = false, testId = 'report-download-menu', label = 'Download report', title }) {
  const items = [
    { label: 'Download visual report (PDF)', onSelect: onVisual },
    { label: 'Download CSV (.csv)', onSelect: onCsv },
    { label: 'Download Excel (.xlsx)', onSelect: onXlsx },
    { label: 'Download Word (.docx)', onSelect: onDocx },
    { label: 'Print / Save as PDF', onSelect: onPrint },
  ].filter((item) => item.onSelect);
  return <RowActionMenu label={label} title={title} triggerClassName="btn-outline inline-flex items-center gap-2 bg-white" disabled={disabled}
    data-testid={testId} trigger={<><span>{label}</span><svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2"><path d="m5 7 5 5 5-5" /></svg></>} items={items} />;
}
