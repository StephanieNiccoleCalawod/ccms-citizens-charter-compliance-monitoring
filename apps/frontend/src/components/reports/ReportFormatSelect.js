'use client';

import { REPORT_FORMATS, isReportFormat } from 'ccms-shared/report-formats';

/** Shared selector for report generation forms, using the existing form styles. */
export default function ReportFormatSelect({ value, onChange, id = 'report-format' }) {
  return (
    <div className="min-w-0 w-full">
      <label htmlFor={id} className="label">Report Format</label>
      <select id={id} className="input select-chevron" value={value}
        onChange={(event) => { if (isReportFormat(event.target.value)) onChange(event.target.value); }}>
        {REPORT_FORMATS.map((format) => <option key={format.value} value={format.value} title={format.help}>{format.label}</option>)}
      </select>
    </div>
  );
}
