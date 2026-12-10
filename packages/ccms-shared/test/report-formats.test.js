import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { DEFAULT_REPORT_FORMAT, REPORT_FORMATS, historicalReportFormat, isReportFormat, requestedReportFormat } from '../src/report-formats.js';

test('report formats have unique wire values and historical missing values default to summary', () => {
  assert.equal(DEFAULT_REPORT_FORMAT, 'summary');
  assert.deepEqual(REPORT_FORMATS.map((format) => format.value), ['summary', 'detailed', 'combined']);
  for (const format of REPORT_FORMATS) {
    assert.ok(format.label && format.help && isReportFormat(format.value));
    assert.equal(historicalReportFormat(format.value), format.value);
  }
  assert.equal(historicalReportFormat(null), 'summary');
  assert.equal(historicalReportFormat(undefined), 'summary');
  assert.equal(historicalReportFormat('unexpected'), null);
  assert.equal(isReportFormat('unexpected'), false);
  assert.equal(requestedReportFormat(), 'summary');
  assert.equal(requestedReportFormat(null), null);
  assert.equal(requestedReportFormat('detailed'), 'detailed');
  assert.equal(requestedReportFormat('unexpected'), null);
});
