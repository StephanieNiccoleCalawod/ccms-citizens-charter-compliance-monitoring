import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { manilaClock, workingTimeAt } from '../../src/lib/ui/working-time.js';
import { checkWorkingNow } from '../../src/lib/api/working-time.js';
import { CONFIRM } from '../../src/lib/ui/tier1-confirm.js';

const day = (extra = {}) => ({ is_working_day: true, window: { opening_time: '08:00', closing_time: '17:00' },
  working_intervals: [{ opening_time: '08:00', closing_time: '12:00' }, { opening_time: '13:00', closing_time: '17:00' }], ...extra });

describe('DEF-08: outside working hours is asked once', () => {
  it('Manila clock is UTC+8', () => {
    assert.deepEqual(manilaClock(Date.UTC(2026, 11, 10, 16, 30)), { date: '2026-12-11', time: '00:30' });
  });
  it('mirrors the server: opening minute counts, closing minute and lunch do not', () => {
    assert.equal(workingTimeAt(day(), '08:00').inside, true);
    assert.equal(workingTimeAt(day(), '12:30').inside, false);
    assert.equal(workingTimeAt(day(), '16:59').inside, true);
    assert.equal(workingTimeAt(day(), '17:00').inside, false);
    assert.equal(workingTimeAt({ is_working_day: true, window: { opening_time: '08:00', closing_time: '17:00' } }, '12:30').inside, true);
  });
  it('a non-working day keeps Core reason', () => {
    assert.deepEqual(workingTimeAt({ is_working_day: false, window: null, reason: { code: 'HOLIDAY', description: 'Rizal Day' } }, '10:00'),
      { inside: false, reason: { code: 'HOLIDAY', description: 'Rizal Day' } });
    assert.throws(() => workingTimeAt({}, '10:00'));
  });
  it('asks Core through the calendar route with the office, date and minute', async () => {
    let url;
    const res = await checkWorkingNow('abc', { now: Date.UTC(2026, 11, 10, 2, 5), fetcher: async (u) => { url = u; return day(); } });
    assert.equal(url, '/api/calendar/is-working-day?date=2026-12-10&officeId=abc&includeIntervals=true&time=10%3A05');
    assert.equal(res.inside, true);
  });
  it('one dialog: "Add transaction outside working hours?" with "Add anyway"', () => {
    const c = CONFIRM.addOutsideHours({ code: 'OUTSIDE_OFFICE_HOURS', opening_time: '08:00', closing_time: '17:00' });
    assert.equal(c.title, 'Add transaction outside working hours?');
    assert.equal(c.confirmLabel, 'Add anyway');
    assert.doesNotMatch(c.message, /Add anyway\?/);
    assert.equal(CONFIRM.addTransaction(false).title, 'Add transaction?');
  });
  it('the form checks first and sends confirmOutsideHours only from that one dialog', () => {
    const form = readFileSync(new URL('../../src/components/transactions/StartTransactionForm.js', import.meta.url), 'utf8');
    assert.ok(form.includes('await checkWorkingNow(officeId)'));
    assert.ok(form.includes("notify.confirm({ ...CONFIRM.addOutsideHours(hours.reason), onConfirm: () => sendStart({ ...body, confirmOutsideHours: true }) });"));
    assert.ok(!form.includes('title="Add outside working hours"'));
  });
});
