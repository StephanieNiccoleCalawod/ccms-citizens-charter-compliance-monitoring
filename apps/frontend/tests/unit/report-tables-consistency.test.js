// Report-table handoff (December 4, 2026): the screen, the printed page and the Word file show the same table and the same
// dates. The screen formats header dates with date-format.js; the Word files (oversight-service and the browser) use the
// shared manilaDateTime. These must always produce the same text.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { manilaDateTime, manilaStamp, minutesText as sharedMinutes } from 'ccms-shared/report-tables';
import { formatDateTime, formatManilaStamp } from '../../src/lib/ui/date-format.js';
import { minutesText } from '../../src/lib/ui/insights.js';
import { ratingsForService, ratingsLine, ratingsLineParts, tenPointScore } from '../../src/lib/ui/ratings.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('one date and duration format for screen, print and Word', () => {
  it('Date created reads the same on the screen and in Word (Asia/Manila)', () => {
    for (const iso of ['2026-12-04T14:58:00Z', '2026-12-04T16:30:00Z', '2026-01-01T00:00:00Z', '2026-06-30T03:07:00.123Z', '2026-12-04T10:58:00+08:00']) {
      assert.equal(manilaDateTime(iso), formatDateTime(iso), iso);
    }
    for (const stamp of ['2026-11-24 00:05', '2026-11-24 12:00', '2026-11-24 23:59']) assert.equal(manilaStamp(stamp), formatManilaStamp(stamp), stamp);
    for (const m of [0, 1, 59, 60, 61, 135, 1440]) assert.equal(sharedMinutes(m), minutesText(m), String(m));
  });

  it('the three sheets render their table through the one ReportTable component and the shared definitions', () => {
    assert.match(read('src/components/reports/ReportDetail.js'), /officeReportTable\(report\)/);
    assert.match(read('src/components/reports/PeopleReportSheet.js'), /peopleReportTable\(report, \{ officeNames \}\)/);
    assert.match(read('src/components/reports/MyLogSheet.js'), /transactionReportTable\(report\)/);
    for (const file of ['ReportDetail.js', 'PeopleReportSheet.js', 'MyLogSheet.js']) assert.match(read(`src/components/reports/${file}`), /<ReportTable /, file);
    const download = read('src/lib/ui/report-download.js');
    assert.match(download, /buildReportDocument\(docx, exportDocxSpec\(data\)\)/, 'browser Word files use the shared portrait layout');
  });

  it('print: portrait page, repeated maroon headings, column widths from the shared definition, wrapping cells', () => {
    const css = read('src/app/globals.css');
    assert.match(css, /@page\s*\{[^}]*size:\s*portrait;/);
    assert.match(css, /\.report-print-area thead,\s*\n\s*\.doc-print-area thead\s*\{\s*display: table-header-group;/);
    assert.match(css, /\.report-print-area table\.report-grid \{\s*table-layout: fixed;/);
    assert.match(css, /overflow-wrap: anywhere;/);
    assert.match(read('src/components/reports/ReportTable.js'), /<col key=\{c\.key\} style=\{c\.width \? \{ width: `\$\{c\.width\}%` \} : undefined\} \/>/);
  });
});

describe('Service ratings in the Office Report', () => {
  const summary = { items: [{ service_id: 'S1', service_name: 'TOR', count: 3, average: 4 }, { service_id: 's2', service_name: 'Diploma', count: 1, average: 2 }], total_count: 4, average: 3.5 };

  it('a named-service report shows only that service, its total recomputed', () => {
    assert.deepEqual(ratingsForService(summary, 's1'), { ...summary, items: [summary.items[0]], total_count: 3, average: 4 });
    assert.equal(ratingsForService(summary, null), summary);
    assert.deepEqual(ratingsForService(summary, 'other').items, []);
  });

  it('print shows one line: the 1–5 average as a 10-point score, the response count, or no ratings / unavailable', () => {
    // 4.3 / 5 from 12 responses → 8.6/10.
    const twelve = { items: [{ service_id: 's1', count: 12, average: 4.3 }], total_count: 12, average: 4.3 };
    assert.equal(ratingsLine({ data: twelve }), 'Service rating — 8.6/10 average · 12 responses');
    assert.deepEqual(ratingsLineParts({ data: twelve }), { lead: 'Service rating — ', score: '8.6/10', rest: ' average · 12 responses' });
    assert.equal(ratingsLine({ data: summary }), 'Service rating — 7.0/10 average · 4 responses');
    assert.equal(ratingsLine({ data: { items: [{ count: 1, average: 5 }], total_count: 1, average: 5 } }), 'Service rating — 10.0/10 average · 1 response');
    assert.equal(ratingsLine({ data: { items: [], total_count: 0, average: null } }), 'Service rating — No ratings for this period.');
    assert.equal(ratingsLine({ failed: true }), 'Service rating unavailable.');
    assert.equal(ratingsLine({ data: null }), 'Service rating unavailable.');
    assert.equal(ratingsLine({ loading: true }), 'Service rating — loading…');
  });

  it('the 10-point score is the 1–5 average times two, one decimal', () => {
    assert.equal(tenPointScore(4.3), '8.6');
    assert.equal(tenPointScore(4.27), '8.5');
    assert.equal(tenPointScore(4.33), '8.7');
    assert.equal(tenPointScore(1), '2.0');
    assert.equal(tenPointScore(null), null);
  });

  it('only the score is bold and slightly larger; the line is left-aligned', () => {
    const section = read('src/components/ratings/RatingsSection.js');
    assert.match(section, /<p className="text-left text-sm" data-testid="report-ratings-line">/);
    assert.match(section, /<strong className="text-base font-bold" aria-label=\{`Average rating \$\{score\}`\}/);
  });
});
