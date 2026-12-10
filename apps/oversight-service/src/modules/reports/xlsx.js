// UAT-08: Excel export of a report. Title block like the report sheet (university, title, office, period, version, generated,
// published), then the same table as the CSV (one row per service plus the total row, every column), with the system's PUP
// maroon header. Written as a real .xlsx by write-excel-file (exact version in package.json). Numbers stay numbers; text is
// always written as text, never as a formula, so a value that starts with = + - @ cannot run in Excel.
import writeExcelFile from 'write-excel-file/node';
import { sectionWorkbook, transactionExportSections } from 'ccms-shared/report-tables';
import { HEAD, reportTable } from './csv.js';
import { officeReportScope } from './docx.js';
import { MAROON, MAROON_TINT, REPORT_TITLE, UNIVERSITY_LINE, formatDateTime, officeExportTitle, periodSentence, publishedSentence, versionSentence } from './report-text.js';

export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const HEADER_COLOR = `#${MAROON}`;
const TINT = `#${MAROON_TINT}`;
const THIN = { borderColor: '#D9C4C4', borderStyle: 'thin' };
// Column widths by position in the CSV table: Office, Period, From, To, Version, Status, Service, then the figures.
const WIDTHS = [42, 14, 12, 12, 9, 12, 50];
// The percentage columns, written as numbers with a % format: "% finished on time" and "% finished early".
const PERCENT_COLUMNS = new Set([HEAD.indexOf('% finished on time'), HEAD.indexOf('% finished early')]);
const FONT = { fontFamily: 'Inter' };

function body(value, index, total) {
  const style = { ...FONT, ...THIN, ...(total ? { fontWeight: 'bold', backgroundColor: TINT } : {}) };
  if (value === null || value === undefined || value === '') return { value: null, type: String, ...style };
  if (typeof value === 'number' && Number.isFinite(value)) return { value, type: Number, align: 'right', ...(PERCENT_COLUMNS.has(index) ? { format: '0.0"%"' } : {}), ...style };
  return { value: String(value), type: String, ...(index >= 7 ? { align: 'right' } : {}), ...style };
}

/** @returns {Promise<Buffer>} */
export async function reportToXlsx(report) {
  const sections = transactionExportSections(report, true);
  if (sections) {
    const { rows, options } = sectionWorkbook(sections, officeExportTitle(report), [report.figures.basis].filter(Boolean));
    return writeExcelFile(rows, options).toBuffer();
  }
  const { head, rows } = reportTable(report);
  const note = (label, value) => [{ value: label, type: String, fontWeight: 'bold', ...FONT }, { value: String(value), type: String, ...FONT }];
  const data = [
    [{ value: UNIVERSITY_LINE, type: String, fontWeight: 'bold', textColor: '#4A0808', fontSize: 10, ...FONT }],
    [{ value: REPORT_TITLE, type: String, fontWeight: 'bold', fontSize: 18, textColor: HEADER_COLOR, ...FONT }],
    [{ value: officeReportScope(report), type: String, fontWeight: 'bold', fontSize: 12, ...FONT }],
    note('Period', periodSentence(report)),
    note('Version', versionSentence(report)),
    note('Date created', formatDateTime(report.generated_at) || '—'),
    ...(report.published_at ? [note('Published', publishedSentence(report))] : []),
    ...(report.status === 'DRAFT' ? [[{ value: 'Draft: the figures are not official until the report is published.', type: String, fontWeight: 'bold', textColor: HEADER_COLOR, ...FONT }]] : []),
    [],
    head.map((label) => ({ value: label, type: String, fontWeight: 'bold', textColor: '#FFFFFF', backgroundColor: HEADER_COLOR, wrap: true, align: 'center', alignVertical: 'center', ...FONT, ...THIN })),
    ...rows.map((line, r) => line.map((value, i) => body(value, i, r === rows.length - 1))),
  ];
  return writeExcelFile(data, { sheet: 'Report', orientation: 'landscape', columns: head.map((label, i) => ({ width: WIDTHS[i] ?? (label.length > 40 ? 22 : 16) })) }).toBuffer();
}
