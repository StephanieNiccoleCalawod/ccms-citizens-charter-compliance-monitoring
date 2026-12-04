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

test('UAT-08 Excel file is a real xlsx: title block like the report sheet, the same table as the CSV, numbers as numbers, text never a formula', async () => {
  const files = unzip(await reportToXlsx(REPORT));
  assert.ok(files['[Content_Types].xml'] && files['xl/workbook.xml'] && files['xl/worksheets/sheet1.xml']);
  assert.match(files['xl/workbook.xml'], /name="Report"/);
  const sheet = files['xl/worksheets/sheet1.xml'];
  const { head } = reportTable(REPORT);
  assert.doesNotMatch(sheet, /<f[ >]/, 'no formula cell');
  const strings = files['xl/sharedStrings.xml'] ?? '';
  assert.ok(strings.includes('=1+1 Résumé &amp; &lt;request&gt;'), 'the text is kept as text, escaped');
  for (const label of head) assert.ok(strings.includes(label.replaceAll('&', '&amp;')), `header: ${label}`);
  for (const line of ['POLYTECHNIC UNIVERSITY OF THE PHILIPPINES, QUEZON CITY', 'Office Accomplishment Report', 'Monthly, 11/01/2026 – 11/30/2026', '2 (Published)', 'Total (all services)']) assert.ok(strings.includes(line), line);
  assert.match(sheet, /<v>12\.5<\/v>/);
  assert.match(sheet, /<v>80<\/v>/);
  assert.match(files['xl/styles.xml'], /800000/, 'the PUP maroon header');
});

test('UAT-08 Word file is a real portrait docx laid out like the printed report: letterhead and footer on every page, title, facts, the seven-column table, notes and signature lines', async () => {
  const files = unzip(await reportToDocx({ ...REPORT, office_id: 'aaaaaaaa-0000-4000-8000-000000000001' }));
  assert.ok(files['[Content_Types].xml'] && files['word/document.xml']);
  assert.ok(Object.keys(files).filter((name) => /^word\/media\/.+\.png$/.test(name)).length >= 3, 'the seal, Bagong Pilipinas mark and accreditation marks are inside the file');
  const xml = files['word/document.xml'];
  const header = Object.entries(files).find(([name]) => /^word\/header\d*\.xml$/.test(name))?.[1] ?? '';
  const footer = Object.entries(files).find(([name]) => /^word\/footer\d*\.xml$/.test(name))?.[1] ?? '';
  for (const line of ['REPUBLIC OF THE PHILIPPINES', 'POLYTECHNIC UNIVERSITY OF THE PHILIPPINES', 'QUEZON CITY CAMPUS']) assert.ok(header.includes(line), `letterhead: ${line}`);
  assert.ok(footer.includes('quezoncity@pup.edu.ph'), 'the letterhead footer');
  assert.match(xml, /w:orient="portrait"/);
  assert.match(xml, /w:fill="800000"/, 'the PUP maroon table header');
  assert.match(xml, /<w:tblHeader\/>/, 'the heading row repeats on every page');
  for (const line of ['Office Accomplishment Report', 'École =HYPERLINK', 'Whole Service', 'Monthly, 11/01/2026 – 11/30/2026', 'Date created', '12/01/2026 10:00 AM',
    '2 (Published)', '=1+1 Résumé &amp; &lt;request&gt;', 'Total (all services)', 'On-time rate', '80%', 'Finished early', 'Received counts transactions by start date', 'Prepared by', 'Office Head', 'Noted by']) {
    assert.ok(xml.includes(line), line);
  }
  // The columns the PM moved to CSV/Excel only are not in the Word table.
  for (const gone of ['Late (auto-closed)', 'Queue wait', 'Not in student registry', 'Open now</w:t>']) assert.ok(!xml.includes(gone), gone);
  assert.ok(!xml.includes('>Generated<'), 'the header says Date created, not Generated');
});

test('UAT-08 Whole Office in Word: each service names its office, the scope is Whole Office and the Super Admin prepares it', async () => {
  const whole = { ...REPORT, office_id: null, office_name: null, figures: { ...REPORT.figures, services: [{ ...REPORT.figures.services[0], service_name: 'Transcript', office_name: 'Registrar' }] } };
  const xml = unzip(await reportToDocx(whole))['word/document.xml'];
  for (const line of ['Whole Office', 'Registrar — Transcript', 'Super Admin']) assert.ok(xml.includes(line), line);
  const { rows } = reportTable(whole);
  assert.deepEqual([rows[0][0], rows.at(-1)[0]], ['Registrar', 'Whole Office'], 'CSV/Excel name each service office, and the total row the Whole Office scope');
});

test('UAT-08 dates and times are written as the screen writes them (Manila) and a draft says it is not official', async () => {
  const draft = { ...REPORT, status: 'DRAFT', generated_at: '2026-11-28T17:48:00Z', published_at: '2026-11-30T12:51:00Z', published_by_name: 'Emy Monsoon' };
  const xml = unzip(await reportToDocx(draft))['word/document.xml'];
  assert.ok(xml.includes('11/29/2026 1:48 AM'));
  assert.ok(xml.includes('Emy Monsoon, 11/30/2026 8:51 PM'));
  assert.ok(xml.includes('Draft: the figures are not official until the report is published.'));
});

test('UAT-08 an empty report still gives both files (the total row only)', async () => {
  const empty = { office_name: 'Registrar', period_type: 'weekly', from: '2026-11-01', to: '2026-11-07', figures: { services: [], total: {} } };
  assert.ok((unzip(await reportToXlsx(empty))['xl/sharedStrings.xml'] ?? '').includes('Total (all services)'));
  assert.ok(unzip(await reportToDocx(empty))['word/document.xml'].includes('Total (all services)'));
});
