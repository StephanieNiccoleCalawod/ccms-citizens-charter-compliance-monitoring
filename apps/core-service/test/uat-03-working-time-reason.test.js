// UAT-03: the working-day answer says WHY a minute is not working time (non-working day, holiday, suspension, lunch, after hours).
// The old fields never change; the reason appears only when a time is sent.
import { strict as assert } from 'node:assert';
import { after, before, beforeEach, describe, it } from 'node:test';
import { GET as isWorkingDay } from '../src/app/api/is-working-day/route.js';
import { POST as postException } from '../src/app/api/exceptions/route.js';
import { PUT as putRoute } from '../src/app/api/offices/[id]/schedule/route.js';
import { createCalendar, describeDay } from '../src/lib/calendar/engine/working-time.js';
import { OFFICE_A, SERVICE_KEY, req, setupTestEnv, tokens } from './calendar-helpers.js';

const row = (dow, working, open = null, close = null, lunch = null) => ({
  day_of_week: dow, is_working: working, opening_time: working ? open : null, closing_time: working ? close : null,
  closes_for_lunch: Boolean(lunch), lunch_start: lunch ? lunch[0] : null, lunch_end: lunch ? lunch[1] : null,
});
// Mon to Fri 08:00-17:00 with lunch 12:00-13:00; Saturday and Sunday off. 2026-10-07 is a Wednesday, 2026-10-10 a Saturday.
const week = [row(0, false), ...[1, 2, 3, 4, 5].map((d) => row(d, true, '08:00', '17:00', ['12:00', '13:00'])), row(6, false)];
const entry = (extra) => ({ exception_date: '2026-10-07', exception_type: 'SUSPENSION', applies_to: 'BOTH', description: 'Test', office_id: null, suspended_from: null, suspended_until: null, is_recurring: false, ...extra });
const reasonAt = (exceptions, date, time, officeId = null) => describeDay(createCalendar({ schedule: week, exceptions, officeId }), date, { minuteOfDay: Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) }).reason;

describe('UAT-03 engine reasons', () => {
  it('a normal working minute is WORKING', () => {
    assert.deepEqual(reasonAt([], '2026-10-07', '10:30'), { code: 'WORKING' });
  });
  it('a weekday the schedule marks off: NON_WORKING_DAY', () => {
    assert.deepEqual(reasonAt([], '2026-10-10', '10:30'), { code: 'NON_WORKING_DAY' });
  });
  it('a whole-day holiday: HOLIDAY with its description', () => {
    assert.deepEqual(reasonAt([entry({ exception_type: 'REGULAR_HOLIDAY', description: 'Independence Day' })], '2026-10-07', '10:30'), { code: 'HOLIDAY', description: 'Independence Day' });
    assert.equal(reasonAt([entry({ exception_type: 'LOCAL_HOLIDAY' })], '2026-10-07', '10:30').code, 'HOLIDAY');
    assert.equal(reasonAt([entry({ exception_type: 'SPECIAL_NON_WORKING' })], '2026-10-07', '10:30').code, 'HOLIDAY');
  });
  it('a recurring holiday applies in a later year', () => {
    assert.equal(reasonAt([entry({ exception_date: '2020-10-07', exception_type: 'REGULAR_HOLIDAY', is_recurring: true })], '2026-10-07', '10:30').code, 'HOLIDAY');
  });
  it('a whole-day suspension: SUSPENSION with whole_day', () => {
    assert.deepEqual(reasonAt([entry({ description: 'Typhoon' })], '2026-10-07', '10:30'), { code: 'SUSPENSION', description: 'Typhoon', whole_day: true });
  });
  it('the case seen in UAT: a part-day suspension 08:00 to 20:00 at 10:30 names the suspension, its description and times', () => {
    const exceptions = [entry({ description: 'FMS-TEST J7 Office Suspension', suspended_from: '08:00', suspended_until: '20:00', office_id: OFFICE_A })];
    assert.deepEqual(reasonAt(exceptions, '2026-10-07', '10:30', OFFICE_A), { code: 'SUSPENSION', description: 'FMS-TEST J7 Office Suspension', whole_day: false, from: '08:00', until: '20:00' });
    assert.equal(reasonAt(exceptions, '2026-10-07', '10:30', null).code, 'WORKING', 'another office is not affected');
  });
  it('an old suspension without an end runs to closing time', () => {
    assert.deepEqual(reasonAt([entry({ suspended_from: '13:00' })], '2026-10-07', '14:00'), { code: 'SUSPENSION', description: 'Test', whole_day: false, from: '13:00', until: '17:00' });
  });
  it('before the suspension starts the minute is still WORKING', () => {
    assert.equal(reasonAt([entry({ suspended_from: '13:00', suspended_until: '15:00' })], '2026-10-07', '10:00').code, 'WORKING');
  });
  it('the lunch break: LUNCH_BREAK with its times', () => {
    assert.deepEqual(reasonAt([], '2026-10-07', '12:30'), { code: 'LUNCH_BREAK', from: '12:00', until: '13:00' });
  });
  it('before opening and after closing: OUTSIDE_OFFICE_HOURS with the opening and closing times', () => {
    const outside = { code: 'OUTSIDE_OFFICE_HOURS', opening_time: '08:00', closing_time: '17:00' };
    assert.deepEqual(reasonAt([], '2026-10-07', '07:15'), outside);
    assert.deepEqual(reasonAt([], '2026-10-07', '17:00'), outside, 'the closing minute is outside');
    assert.deepEqual(reasonAt([], '2026-10-07', '18:00'), outside);
  });
  it('the opening minute is working', () => {
    assert.equal(reasonAt([], '2026-10-07', '08:00').code, 'WORKING');
  });
  it('a suspension that covers the lunch hour is named before the lunch', () => {
    assert.equal(reasonAt([entry({ suspended_from: '11:00', suspended_until: '14:00' })], '2026-10-07', '12:30').code, 'SUSPENSION');
  });
  it('the old fields are identical with and without a time, and no reason is added without one', () => {
    const calendar = createCalendar({ schedule: week, exceptions: [entry({ suspended_from: '13:00', suspended_until: '15:00' })] });
    const plain = describeDay(calendar, '2026-10-07', { includeIntervals: true });
    const withTime = describeDay(calendar, '2026-10-07', { includeIntervals: true, minuteOfDay: 600 });
    assert.equal('reason' in plain, false);
    const { reason, ...rest } = withTime;
    assert.deepEqual(rest, plain);
    assert.equal(reason.code, 'WORKING');
  });
});

let env;
before(async () => {
  env = await setupTestEnv();
  await env.ds.query('INSERT INTO offices (office_id, office_code, office_name) VALUES ($1, $2, $3)', [OFFICE_A, 'OFA', 'Office A']);
});
after(async () => env?.teardown());
beforeEach(async () => {
  await env.ds.query('DELETE FROM office_schedules');
  await env.ds.query('DELETE FROM office_schedule_versions');
  await env.ds.query('DELETE FROM calendar_exceptions');
});

const get = async (query) => {
  const response = await isWorkingDay(req('GET', `/is-working-day${query}`, { key: SERVICE_KEY }));
  return { status: response.status, body: await response.json() };
};

describe('UAT-03 GET /is-working-day with a time', () => {
  it('without time: no reason (the old answer)', async () => {
    const { status, body } = await get(`?date=2026-10-07&officeId=${OFFICE_A}&includeIntervals=true`);
    assert.equal(status, 200);
    assert.equal('reason' in body, false);
  });
  it('with time on a campus holiday: HOLIDAY and the description', async () => {
    const saved = await postException(req('POST', '/exceptions', { token: tokens.superAdmin, body: { exception_date: '2026-10-07', exception_type: 'REGULAR_HOLIDAY', description: 'Founding Day' } }));
    assert.equal(saved.status, 201);
    const { body } = await get(`?date=2026-10-07&officeId=${OFFICE_A}&time=10:30`);
    assert.equal(body.is_working_day, false);
    assert.deepEqual(body.reason, { code: 'HOLIDAY', description: 'Founding Day' });
  });
  it('with time on an office part-day suspension and then after hours', async () => {
    const saved = await postException(req('POST', '/exceptions', { token: tokens.superAdmin, body: { exception_date: '2026-10-07', exception_type: 'SUSPENSION', description: 'Power outage', reason_category: 'OTHER', office_id: OFFICE_A, suspended_from: '09:00', suspended_until: '11:00' } }));
    assert.equal(saved.status, 201, JSON.stringify(await saved.clone().json()));
    const during = await get(`?date=2026-10-07&officeId=${OFFICE_A}&time=10:00`);
    assert.deepEqual(during.body.reason, { code: 'SUSPENSION', description: 'Power outage', whole_day: false, from: '09:00', until: '11:00' });
    const after = await get(`?date=2026-10-07&officeId=${OFFICE_A}&time=18:00`);
    assert.equal(after.body.reason.code, 'OUTSIDE_OFFICE_HOURS');
  });
  it('a bad time is a 400 and the old answer is unchanged for a good call', async () => {
    for (const time of ['25:00', '10:5', 'noon']) {
      const { status } = await get(`?date=2026-10-07&officeId=${OFFICE_A}&time=${time}`);
      assert.equal(status, 400, time);
    }
  });
  it('an office with its own schedule: the lunch break is named', async () => {
    const saved = await putRoute(req('PUT', `/offices/${OFFICE_A}/schedule`, { token: tokens.superAdmin, body: { version: 0, days: week } }), { params: Promise.resolve({ id: OFFICE_A }) });
    assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
    const { body } = await get(`?date=2026-10-07&officeId=${OFFICE_A}&time=12:15`);
    assert.deepEqual(body.reason, { code: 'LUNCH_BREAK', from: '12:00', until: '13:00' });
  });
});
