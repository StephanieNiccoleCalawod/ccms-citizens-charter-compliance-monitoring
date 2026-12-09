// DEF-18: every complaint figure says it covers complaints filed through CCMS only (source checks, not a browser).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { COMPLAINT_SCOPE_NOTE } from '../../src/lib/ui/people-report.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const NOTE = '<p className="text-xs text-ink-muted" data-testid="complaint-scope-note">{COMPLAINT_SCOPE_NOTE}</p>';

describe('DEF-18 complaint footnote', () => {
  it('has the PM wording', () => assert.equal(COMPLAINT_SCOPE_NOTE, 'Figures cover complaints filed through CCMS only.'));
  it('shows on the Office Head dashboard, Office Home and the staff report on screen', () => {
    for (const f of ['src/components/dashboard/office-head/ComplaintsTab.js', 'src/components/home/KpiHome.js', 'src/components/reports/PeopleReportSheet.js']) assert.ok(read(f).includes(NOTE), f);
  });
  it('is in the downloaded staff report notes', () => {
    assert.ok(read('src/lib/ui/report-download.js').includes('complaintsNote(report), COMPLAINT_SCOPE_NOTE]'));
  });
});
