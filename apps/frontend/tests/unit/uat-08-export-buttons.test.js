import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ROLE_LIST } from 'ccms-shared/roles';
import { downloadReportCsv, downloadReportDocx, downloadReportFile, downloadReportXlsx } from '../../src/lib/api/reports.js';
import { reportActions } from '../../src/lib/ui/reports.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('downloadReportFile / xlsx / docx (UAT-08)', () => {
  it('calls export.csv, export.xlsx, and export.docx with the bearer token and preserves content-disposition filenames', async () => {
    const seen = [];
    const makeFetch = (disposition) => async (url, init) => {
      seen.push([url, init.headers.authorization, init.credentials]);
      return {
        ok: true,
        headers: new Headers(disposition ? { 'content-disposition': disposition } : {}),
        blob: async () => new Blob(['bytes']),
      };
    };

    const csv = await downloadReportCsv('r1', { fetchImpl: makeFetch('attachment; filename="CCCMS_Report_Registrar_12032026.csv"'), token: 't1' });
    const xlsx = await downloadReportXlsx('r1', { fetchImpl: makeFetch('attachment; filename="CCCMS_Report_Registrar_12032026.xlsx"'), token: 't2' });
    const docx = await downloadReportDocx('r1', { fetchImpl: makeFetch('attachment; filename="CCCMS_Report_Registrar_12032026.docx"'), token: 't3' });

    assert.deepEqual(seen, [
      ['/api/logs/reports/r1/export.csv', 'Bearer t1', 'same-origin'],
      ['/api/logs/reports/r1/export.xlsx', 'Bearer t2', 'same-origin'],
      ['/api/logs/reports/r1/export.docx', 'Bearer t3', 'same-origin'],
    ]);
    assert.equal(csv.filename, 'CCCMS_Report_Registrar_12032026.csv');
    assert.equal(xlsx.filename, 'CCCMS_Report_Registrar_12032026.xlsx');
    assert.equal(docx.filename, 'CCCMS_Report_Registrar_12032026.docx');

    const fallbackXlsx = await downloadReportXlsx('r1', { fetchImpl: makeFetch(null), token: 't4' });
    const fallbackDocx = await downloadReportDocx('r1', { fetchImpl: makeFetch(null), token: 't5' });
    assert.equal(fallbackXlsx.filename, 'report.xlsx');
    assert.equal(fallbackDocx.filename, 'report.docx');
  });

  it('rejects unsupported formats synchronously', async () => {
    await assert.rejects(downloadReportFile('r1', 'pdf', { token: 't' }), /Unsupported report export format/);
  });

  it('preserves status === 403 on failure so ReportDetail triggers LockedNotice for EXPORT_CSV', async () => {
    for (const [fn, ext] of [[downloadReportCsv, 'csv'], [downloadReportXlsx, 'xlsx'], [downloadReportDocx, 'docx']]) {
      await assert.rejects(
        fn('r1', { fetchImpl: async () => ({ ok: false, status: 403 }), token: 't' }),
        (err) => err instanceof Error && err.status === 403 && /permission/i.test(err.message),
        ext,
      );
    }
  });
});

describe('reportActions (UAT-08)', () => {
  it('enables csv, xlsx, and docx whenever a report is present, leaving server access checks authoritative', () => {
    for (const role of ROLE_LIST) {
      const actions = reportActions({ report_id: 'r1', status: 'PUBLISHED' }, role);
      assert.equal(actions.csv, true, role);
      assert.equal(actions.xlsx, true, role);
      assert.equal(actions.docx, true, role);
    }
    assert.deepEqual(reportActions(null, ROLE_LIST[0]), { publish: false, correct: false, csv: false, xlsx: false, docx: false, print: false });
  });
});

describe('wiring: Download Excel and Download Word buttons on ReportDetail (UAT-08)', () => {
  const detail = read('src/components/reports/ReportDetail.js');

  it('offers CSV, Excel, and Word through the shared download menu', () => {
    assert.match(detail, /<DownloadReportMenu/);
    assert.match(detail, /onCsv=\{actions\.csv \? doCsv : null\}/);
    assert.match(detail, /onXlsx=\{actions\.xlsx \? doXlsx : null\}/);
    assert.match(detail, /onDocx=\{actions\.docx \? doDocx : null\}/);
  });

  it('reuses EXPORT_CSV LockedNotice when any of the three exports returns 403', () => {
    assert.match(detail, /EXPORT_KINDS = new Set\(\['csv', 'xlsx', 'docx'\]\)/);
    assert.match(detail, /setLocked\(EXPORT_KINDS\.has\(kind\) && failure\?\.status === 403\)/);
    assert.match(detail, /permissionKey="EXPORT_CSV"/);
  });
});
