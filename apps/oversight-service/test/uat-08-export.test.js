// UAT-08: Excel and Word exports of a report. Built without a database: the files are opened here by reading their zip parts.
import { strict as assert } from 'node:assert';
import { inflateRawSync } from 'node:zlib';
import { test } from 'node:test';
import { reportFilename, reportTable } from '../src/modules/reports/csv.js';
import { reportToDocx } from '../src/modules/reports/docx.js';
import { reportToXlsx } from '../src/modules/reports/xlsx.js';

/** Reads every file of a zip (stored or deflated) through its central directory. */
function unzip(buffer) {
  const files = {};
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end -= 1;
  assert.ok(end >= 0, 'not a zip file');
  let offset = buffer.readUInt32LE(end + 16);
  for (let i = 0; i < buffer.readUInt16LE(end + 10); i += 1) {
    const method = buffer.readUInt16LE(offset + 10);
    const size = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + size);
    files[name] = (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

const REPORT = {
  office_name: 'École =HYPERLINK("http://x")', period_type: 'monthly', from: '2026-11-01', to: '2026-11-30', version: 2, status: 'PUBLISHED', generated_at: '2026-12-01T02:00:00Z',
  figures: {
    services: [{ service_name: '=1+1 Résumé & <request>', received: 5, results: { on_time: 4, late_total: 1, late_auto_closed: 0, on_time_rate: 80 }, cancelled: 0, pending: { count: 2 }, time: { average_minutes: 12.5, p90_minutes: 30 } }],
    total: { received: 5, results: { on_time: 4, late_total: 1, on_time_rate: 80 }, pending: { count: 2 } },
  },
};

test('UAT-08 filename keeps the CSV pattern with the right extension', () => {
  assert.equal(reportFilename({ office_name: 'Registrar', generated_at: '2026-11-23T16:01:00Z' }, 'xlsx'), 'CCCMS_Report_Registrar_11242026.xlsx');
  assert.equal(reportFilename({ office_name: 'Registrar', generated_at: '2026-11-23T16:01:00Z' }, 'docx'), 'CCCMS_Report_Registrar_11242026.docx');
  assert.equal(reportFilename({ office_name: 'Registrar', generated_at: '2026-11-23T16:01:00Z' }), 'CCCMS_Report_Registrar_11242026.csv');
});

test('UAT-08 Excel file is a real xlsx with the same table as the CSV, numbers as numbers and text never as a formula', async () => {
  const files = unzip(await reportToXlsx(REPORT));
  assert.ok(files['[Content_Types].xml'] && files['xl/workbook.xml'] && files['xl/worksheets/sheet1.xml']);
  assert.match(files['xl/workbook.xml'], /name="Report"/);
  const sheet = files['xl/worksheets/sheet1.xml'];
  const { head, rows } = reportTable(REPORT);
  assert.equal((sheet.match(/<row /g) ?? []).length, 1 + rows.length);
  assert.doesNotMatch(sheet, /<f[ >]/, 'no formula cell');
  const strings = files['xl/sharedStrings.xml'] ?? '';
  assert.ok(strings.includes('=1+1 Résumé &amp; &lt;request&gt;'), 'the text is kept as text, escaped');
  assert.ok(strings.includes(head[0]));
  assert.match(sheet, /<v>12\.5<\/v>/);
  assert.match(sheet, /<v>80<\/v>/);
});

test('UAT-08 Word file is a real docx with the office, the period and one row per service plus the total', async () => {
  const files = unzip(await reportToDocx(REPORT));
  assert.ok(files['[Content_Types].xml'] && files['word/document.xml']);
  const xml = files['word/document.xml'];
  assert.match(xml, /w:orient="landscape"/);
  assert.ok(xml.includes('École =HYPERLINK'));
  assert.ok(xml.includes('Monthly, 11/01/2026 to 11/30/2026'));
  assert.ok(xml.includes('=1+1 Résumé &amp; &lt;request&gt;'));
  assert.ok(xml.includes('Total (all services)'));
  assert.equal((xml.match(/<w:tr[ >]/g) ?? []).length, 3, 'header, one service, total');
});

test('UAT-08 an empty report still gives both files (header and total row only)', async () => {
  const empty = { office_name: 'Registrar', period_type: 'weekly', from: '2026-11-01', to: '2026-11-07', figures: { services: [], total: {} } };
  const sheet = unzip(await reportToXlsx(empty))['xl/worksheets/sheet1.xml'];
  assert.equal((sheet.match(/<row /g) ?? []).length, 2);
  assert.ok(unzip(await reportToDocx(empty))['word/document.xml'].includes('Total (all services)'));
});
