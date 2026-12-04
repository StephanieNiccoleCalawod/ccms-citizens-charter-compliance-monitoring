import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ROLES } from 'ccms-shared/roles';
import { buildPeopleQuery, peopleCsv, peopleRows, peopleScopeText, reportCsvName, scopesFor } from '../../src/lib/ui/people-report.js';
import { peopleFigureTexts, peopleReportTable } from 'ccms-shared/report-tables';
import { getPeopleReport } from '../../src/lib/api/reports.js';

const report = {
  scope: 'all_staff', from: '2026-11-01', to: '2026-11-30',
  items: [{ person_id: 'a', person_name: 'Ana, Cruz', handled: 4, on_time: 3, late: 1, on_time_percent: 75, median_working_minutes: 90, paused_minutes: 0, rating_average: 4.5, rating_count: 2, linked_complaints: null }],
  totals: { handled: 4, on_time: 3, late: 1, on_time_percent: 75 },
};

describe('S8-54 reports by person', () => {
  it('Office Staff only get their own report; heads and admins get all three scopes', () => {
    assert.deepEqual(scopesFor(ROLES.OFFICE_STAFF).map((s) => s.value), ['person']);
    assert.equal(scopesFor(ROLES.OFFICE_HEAD).length, 3);
    assert.equal(scopesFor(ROLES.EXECUTIVE).length, 0);
  });
  it('builds the query and asks for what is missing', () => {
    const user = { id: 'u1', officeId: 'o1' };
    assert.equal(buildPeopleQuery({ role: ROLES.SUPER_ADMIN, scope: 'all_staff', from: '2026-11-01', to: '2026-11-30', user }).error, 'Choose an office.');
    assert.equal(buildPeopleQuery({ role: ROLES.OFFICE_HEAD, scope: 'person', from: '2026-11-01', to: '2026-11-30', user }).error, 'Choose a person.');
    assert.equal(buildPeopleQuery({ role: ROLES.OFFICE_HEAD, scope: 'office', from: '2026-12-01', to: '2026-11-30', user, today: '2026-12-10' }).error, 'The start date must be on or before the end date.');
    assert.deepEqual(buildPeopleQuery({ role: ROLES.OFFICE_STAFF, scope: 'office', from: '2026-11-01', to: '2026-11-30', user }),
      { scope: 'person', officeId: 'o1', personId: 'u1', from: '2026-11-01', to: '2026-11-30' });
  });
  it('S8-6x a Super Admin\'s Whole office explicitly sets wholeOffice with no office_id - unlike every other scope/role', async () => {
    const user = { id: 'u1', officeId: null };
    const wholeQuery = buildPeopleQuery({ role: ROLES.SUPER_ADMIN, scope: 'office', from: '2026-11-01', to: '2026-11-30', user });
    assert.deepEqual(wholeQuery, { scope: 'office', wholeOffice: true, officeId: undefined, personId: undefined, from: '2026-11-01', to: '2026-11-30' });
    // An office picked under a different scope is dropped once "Whole office" is chosen (never silently all-offices-or-one).
    assert.deepEqual(buildPeopleQuery({ role: ROLES.SUPER_ADMIN, scope: 'office', officeId: 'o1', from: '2026-11-01', to: '2026-11-30', user }),
      { scope: 'office', wholeOffice: true, officeId: undefined, personId: undefined, from: '2026-11-01', to: '2026-11-30' });
    const urls = [];
    await getPeopleReport(wholeQuery, (url) => { urls.push(url); return {}; });
    await getPeopleReport(buildPeopleQuery({ role: ROLES.SUPER_ADMIN, scope: 'person', officeId: 'o1', personId: 'p1', from: '2026-11-01', to: '2026-11-30', user }), (url) => { urls.push(url); return {}; });
    assert.equal(urls[0], '/api/operations/reports/people?scope=office&whole_office=true&from=2026-11-01&to=2026-11-30');
    assert.equal(urls[1], '/api/operations/reports/people?scope=person&office_id=o1&person_id=p1&from=2026-11-01&to=2026-11-30');
  });
  it('keeps a person with no records (name visible, every figure "—") and preserves measured zeroes', () => {
    const data = { ...report, items: [
      { person_id: 'empty', person_name: 'Empty Staff', handled: 0, on_time: 0, on_time_percent: null, late: 0, paused_minutes: 0, auto_closed: 0, cancelled: 0, open: 0 },
      { person_id: 'zero', person_name: 'Measured Staff', handled: 1, on_time: 0, on_time_percent: 0, late: 1, median_working_minutes: 0, paused_minutes: 0, auto_closed: 0, cancelled: 0, open: 0 },
    ] };
    const [empty, measured] = data.items.map(peopleFigureTexts);
    for (const key of ['handled', 'onTime', 'early', 'late', 'typical', 'paused', 'autoClosed', 'cancelled', 'open', 'rating', 'complaints']) assert.equal(empty[key], '—');
    assert.ok(peopleReportTable(data).rows.some((r) => r.cells.includes('Empty Staff')), 'the name stays visible');
    assert.equal(measured.onTime, '0 (0%)');
    assert.equal(measured.typical, '0 min');
    assert.equal(measured.paused, '0 min');
    assert.equal(measured.rating, '—');
    assert.ok(peopleCsv(data).includes('Empty Staff,0,0 (?)'));
  });
  it('S8-6x says "All offices" only for a Whole office report with no office_id, never a named office', () => {
    assert.equal(peopleScopeText({ scope: 'office', office_id: null }, '', ''), 'All offices');
    assert.equal(peopleScopeText({ scope: 'office', office_id: 'o1' }, 'Registrar', ''), 'Registrar');
  });
  it('rows contain only individual people', () => {
    const rows = peopleRows(report);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].label, 'Ana, Cruz');
    assert.equal(peopleRows({ ...report, items: [{ person_id: 'b', person_name: null, on_time_percent: null }] })[0].label, 'Name not available');
  });
});

describe('S8-55 CSV', () => {
  it('has a byte-order mark, one header row, MM/DD/YYYY dates and quotes commas', () => {
    const csv = peopleCsv(report);
    assert.ok(csv.startsWith('\uFEFFPerson,'));
    assert.match(csv, /"Ana, Cruz"/);
    assert.match(csv, /11\/01\/2026,11\/30\/2026/);
  });
  it('exports distinct person rows with their own figures', () => {
    const data = { ...report, scope: 'office', items: [report.items[0], { person_id: 'b', person_name: 'Ben', handled: 1, on_time: 0, late: 0, cancelled: 1 }] };
    const rows = peopleRows(data);
    assert.deepEqual(rows.map((r) => [r.label, r.handled, r.cancelled]), [['Ana, Cruz', '4', '-'], ['Ben', '1', '1']]);
    const csv = peopleCsv(data);
    assert.match(csv, /"Ana, Cruz",4,/);
    assert.match(csv, /Ben,1,/);
    assert.doesNotMatch(csv, /All together/);
  });
  it('names the file CCCMS_Report_<Office>_<MMDDYYYY>.csv', () => {
    assert.equal(reportCsvName("Registrar's Office", '2026-11-25'), 'CCCMS_Report_Registrar_s_Office_11252026.csv');
  });
});
