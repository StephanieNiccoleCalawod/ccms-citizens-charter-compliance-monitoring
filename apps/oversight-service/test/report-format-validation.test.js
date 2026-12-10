import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { validateAvailableReportFormat } from '../src/modules/reports/format-validation.js';
import { generateReport, reportDto } from '../src/modules/reports/reports.js';
import { savePersonalDraft } from '../src/modules/reports/personal-reports.js';
import { ROLES } from 'ccms-shared';

test('format validation defaults old requests to summary and fails closed for unsupported values', () => {
  assert.equal(validateAvailableReportFormat({}), 'summary');
  assert.equal(validateAvailableReportFormat({ reportFormat: 'summary' }), 'summary');
  for (const value of ['detailed', 'combined', 'invalid', null, '']) {
    assert.throws(() => validateAvailableReportFormat({ reportFormat: value }));
  }
  assert.throws(() => validateAvailableReportFormat({ report_format: 'detailed' }));
  assert.throws(() => validateAvailableReportFormat({ reportFormat: 'summary', report_format: 'detailed' }));
});

test('aggregate-only roles never receive detailed transaction references', () => {
  const row = { figures: { detail_records: [{ tracking_no: 'private-reference' }], total: { received: 1 } } };
  for (const role of [ROLES.EXECUTIVE, ROLES.OFFICE_STAFF]) {
    const result = reportDto(row, { role });
    assert.equal(result.figures.detail_records, undefined);
    assert.equal(result.figures.total.received, 1);
  }
  assert.equal(reportDto(row, { role: ROLES.OFFICE_HEAD }).figures.detail_records[0].tracking_no, 'private-reference');
  assert.equal(row.figures.detail_records.length, 1, 'redaction does not mutate the frozen snapshot');
});

test('office and personal generation reject unavailable formats before loading records', async () => {
  for (const [generate, role] of [[generateReport, ROLES.OFFICE_HEAD], [savePersonalDraft, ROLES.OFFICE_STAFF]]) {
    await assert.rejects(() => generate(null, { role }, { reportFormat: 'detailed' }), /not available yet/);
    await assert.rejects(() => generate(null, { role }, { reportFormat: 'unknown' }), /valid report format/);
  }
});
