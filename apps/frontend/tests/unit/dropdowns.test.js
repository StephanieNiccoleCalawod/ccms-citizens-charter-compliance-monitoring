import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { dropdownPlacement } from '../../src/lib/ui/dropdown-placement.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('shared dropdown placement', () => {
  it('keeps a long list inside a 320px viewport and aligns it to the field when there is room', () => {
    const atEdge = dropdownPlacement({
      rect: { left: 276, top: 96, width: 120, bottom: 136 },
      viewportWidth: 320,
      viewportHeight: 568,
      listMinWidth: 420,
    });
    assert.equal(atEdge.left, 8);
    assert.equal(atEdge.width, 304);
    assert.equal(atEdge.top, 140);
    assert.equal(atEdge.left + atEdge.width, 312);
  });

  it('stays within a modal panel and opens upward when the lower viewport edge is closer', () => {
    const inModal = dropdownPlacement({
      rect: { left: 222, top: 392, width: 180, bottom: 432 },
      viewportWidth: 480,
      viewportHeight: 480,
      boundary: { left: 16, right: 464 },
      listMinWidth: 500,
    });
    assert.equal(inModal.left, 24);
    assert.equal(inModal.width, 432);
    assert.equal(inModal.bottom, 92);
    assert.ok(inModal.maxHeight <= 256);
  });
});

describe('long-label dropdown integrations', () => {
  const widget = read('src/components/forms/SearchableSelect.js');

  it('uses the shared fixed listbox, clips it to a dialog, scrolls it, and lets Escape close only the list', () => {
    for (const token of [
      'dropdownPlacement',
      "closest('[role=\"dialog\"]')",
      'fixed z-[70]',
      'overscroll-contain',
      'break-words',
      'onBlur={closeAfterFocusLeaves}',
      "event.key === 'Escape'",
      'event.stopPropagation()',
    ]) assert.ok(widget.includes(token), token);
  });

  it('uses the shared control for variable-length Service, Office and Person choices in report modals and dashboard service filters', () => {
    const reports = read('src/components/reports/ReportsPage.js');
    const people = read('src/components/reports/PeopleReport.js');
    const detail = read('src/components/reports/ServiceDetailReport.js');
    const dashboard = read('src/components/dashboard/DashboardAnalytics.js');
    const officeDashboard = read('src/components/dashboard/office-head/OfficeHeadDashboard.js');
    for (const [file, ids] of [
      [reports, ['rf-service', 'rf-office']],
      [people, ['pr-office', 'pr-person']],
      [detail, ['sdr-office', 'sdr-service']],
      [dashboard, ['dashboard-service']],
      [officeDashboard, ['office-head-service']],
    ]) {
      assert.ok(file.includes("import SearchableSelect"));
      for (const id of ids) assert.match(file, new RegExp(`<SearchableSelect[\\s\\S]{0,900}id="${id}"`), id);
    }
  });

  it('keeps short fixed choices on the shared native select styling and constrains it inside flex layouts', () => {
    const css = read('src/app/globals.css');
    assert.match(css, /@utility select-chevron \{\s*@apply min-w-0 appearance-none text-ellipsis/s);
    assert.match(read('src/components/reports/ReportsPage.js'), /id="rf-period" className="input select-chevron"/);
    // The Dashboard's Period is the shared PeriodSelect, which draws the same native select.
    assert.match(read('src/components/dashboard/DashboardAnalytics.js'), /<PeriodSelect id="dashboard-period"/);
    assert.match(read('src/components/dashboard/DashboardFilters.js'), /className="input select-chevron/);
  });
});
