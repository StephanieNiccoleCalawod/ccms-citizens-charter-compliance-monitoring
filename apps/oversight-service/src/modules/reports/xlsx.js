// UAT-08: Excel export of a report. Same table as the CSV (one row per service plus a total row), written as a real .xlsx
// by write-excel-file (exact version in package.json). Numbers stay numbers; text is always written as text, never as a
// formula, so a value that starts with = + - @ cannot run in Excel.
import writeExcelFile from 'write-excel-file/node';
import { reportTable } from './csv.js';

export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const cellOf = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? { value, type: Number } : null;
  return { value: String(value), type: String };
};

/** @returns {Promise<Buffer>} */
export async function reportToXlsx(report) {
  const { head, rows } = reportTable(report);
  const data = [
    head.map((label) => ({ value: label, type: String, fontWeight: 'bold', wrap: true, alignVertical: 'top' })),
    ...rows.map((line) => line.map(cellOf)),
  ];
  return writeExcelFile(data, { sheet: 'Report', columns: head.map((_, i) => ({ width: i === 6 ? 40 : 16 })) }).toBuffer();
}
