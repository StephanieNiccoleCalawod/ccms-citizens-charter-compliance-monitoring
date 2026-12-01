import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ACCESS_TEXT, GRANT_DESTINATION, writtenDate } from '../src/modules/notifications/notifications.js';

describe('S8-52 notices to the requester', () => {
  it('an approval names the real destination and the end date (§6)', () => {
    const text = ACCESS_TEXT.ACCESS_GRANTED('Reports per person', { ends_on: '2026-12-01', permission_key: 'REPORTS_PER_PERSON' }, GRANT_DESTINATION.REPORTS_PER_PERSON);
    assert.match(text, /was approved\./);
    assert.match(text, /report by person/i, 'names where the feature actually is, not just "Access"');
    assert.match(text, /valid until December 1, 2026/);
  });
  it('a CSV approval points at Reports, not Access', () => {
    const text = ACCESS_TEXT.ACCESS_GRANTED('Export reports to CSV', { ends_on: '2026-12-01', permission_key: 'EXPORT_CSV' }, GRANT_DESTINATION.EXPORT_CSV);
    assert.match(text, /Download CSV/);
    assert.equal(GRANT_DESTINATION.EXPORT_CSV.href, '/reports');
    assert.equal(GRANT_DESTINATION.REPORTS_PER_PERSON.href, '/reports');
  });
  it('without a known destination it stays plain (no misleading location)', () => {
    assert.equal(ACCESS_TEXT.ACCESS_GRANTED('an extra permission', { ends_on: '2026-12-24' }, null), 'Your request for “an extra permission” was approved. It is valid until December 24, 2026.');
    assert.match(ACCESS_TEXT.ACCESS_DENIED('Export reports to CSV'), /was not approved/);
    assert.match(ACCESS_TEXT.ACCESS_REVOKED('Export reports to CSV'), /removed by the Super Admin/);
    assert.match(ACCESS_TEXT.ACCESS_EXPIRED('Export reports to CSV'), /has ended/);
  });
  it('writes only real dates', () => { assert.equal(writtenDate('nope'), ''); assert.equal(writtenDate('2027-01-02'), 'January 2, 2027'); });
});
