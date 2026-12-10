import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ROLES } from 'ccms-shared/roles';
import { listReports } from '../../src/lib/api/reports.js';
import { REPORT_LIST_TYPES, reportListFilters } from '../../src/lib/ui/reports.js';

describe('report list filters', () => {
  it('sends selected filters together with pagination to the server', async () => {
    let path;
    await listReports({ status: 'PUBLISHED', officeId: 'office 1', reportType: 'transaction', page: 2, pageSize: 20 }, async (url) => { path = url; });
    const url = new URL(path, 'https://example.test');
    assert.equal(url.searchParams.get('office_id'), 'office 1');
    assert.equal(url.searchParams.get('report_type'), 'transaction');
    assert.equal(url.searchParams.get('status'), 'PUBLISHED');
    assert.equal(url.searchParams.get('page'), '2');
  });

  it('allows only available report types and does not reuse another office or manager filters across roles', () => {
    const filters = { status: 'PUBLISHED', officeId: 'other', reportType: 'transaction' };
    assert.deepEqual(reportListFilters(filters, { role: ROLES.SUPER_ADMIN }), filters);
    assert.deepEqual(reportListFilters(filters, { role: ROLES.OFFICE_HEAD, officeId: 'mine' }), { ...filters, officeId: '' });
    assert.equal(reportListFilters({ ...filters, officeId: 'mine' }, { role: ROLES.OFFICE_HEAD, officeId: 'mine' }).officeId, 'mine');
    for (const role of [ROLES.EXECUTIVE, ROLES.OFFICE_STAFF]) {
      assert.deepEqual(reportListFilters(filters, { role }), { status: 'PUBLISHED', officeId: '', reportType: '' });
    }
    assert.equal(reportListFilters({ reportType: 'invalid' }, { role: ROLES.SUPER_ADMIN }).reportType, '');
    assert.deepEqual(REPORT_LIST_TYPES.map((type) => type.value), ['service_transaction', 'transaction', 'person']);
    assert.equal(reportListFilters({ reportType: 'person' }, { role: ROLES.SUPER_ADMIN }).reportType, 'person');
    assert.equal(reportListFilters({ reportType: 'person' }, { role: ROLES.OFFICE_HEAD, officeId: 'mine' }).reportType, '');
  });

  it('treats a previously saved Superseded filter as All', () => {
    for (const role of [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.EXECUTIVE, ROLES.OFFICE_STAFF]) {
      assert.equal(reportListFilters({ status: 'SUPERSEDED' }, { role }).status, '');
    }
    const page = readFileSync(new URL('../../src/components/reports/ReportsPage.js', import.meta.url), 'utf8');
    assert.match(page, /value !== 'SUPERSEDED'/);
  });

  it('renders both controls only for managers and resets pagination without clearing the other filters', () => {
    const page = readFileSync(new URL('../../src/components/reports/ReportsPage.js', import.meta.url), 'utf8');
    assert.match(page, /\{manage \? \([\s\S]*?id="report-office-filter"[\s\S]*?id="report-type-filter"/);
    assert.match(page, /setFilters\(\(current\) => \(\{ \.\.\.current, \[key\]: value \}\)\); setPage\(1\)/);
    assert.match(page, /onEmptyAction=\{hasListFilters \? clearListFilters/);
    assert.match(page, /listReports\(\{ \.\.\.listFilters, page, pageSize \}\)/);
    assert.match(page, /<option value="">All reports<\/option>/);
    assert.match(page, /!type\.adminOnly \|\| user\.role === ROLES\.SUPER_ADMIN/);
    assert.match(page, /target\.kind === 'person'/);
  });
});
