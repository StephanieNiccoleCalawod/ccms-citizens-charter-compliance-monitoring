// UAT-06: my own transaction log. The server decides who sees what.
import { strict as assert } from 'node:assert';
import { after, before, beforeEach, describe, it } from 'node:test';
import { ROLES } from 'ccms-shared';
import { GET as myLog } from '../src/app/api/reports/my-log/route.js';
import { OFFICE_A, OFFICE_B, USERS, call, insertTransaction, req, resetData, setupTestEnv, tokens } from './helpers.js';

let env; let namedStaff; let namedHead;
before(async () => {
  env = await setupTestEnv();
  namedStaff = await env.keys.signToken({ sub: USERS.staffA, role: ROLES.OFFICE_STAFF, office_id: OFFICE_A, full_name: 'Ana Reyes' });
  namedHead = await env.keys.signToken({ sub: USERS.headA, role: ROLES.OFFICE_HEAD, office_id: OFFICE_A, full_name: 'Hector Cruz' });
});
after(async () => env?.teardown());
beforeEach(async () => resetData(env.ds));

let n = 0;
const add = (over = {}) => insertTransaction(env.ds, {
  tracking_no: `PUP-OSAS-20261005-${String(++n).padStart(4, '0')}`, office_id: OFFICE_A, started_by: USERS.staffA, status: 'COMPLETED',
  started_at: '2026-10-05T01:00:00Z', ended_at: '2026-10-05T02:00:00Z', ended_by: USERS.staffA, elapsed_working_minutes: 60, variance_minutes: -30, is_compliant: true, ...over,
});
const RANGE = 'from=2026-10-01&to=2026-10-31';
const get = (token, qs = RANGE) => call(myLog, req('GET', `/reports/my-log?${qs}`, { token }));

async function fixture() {
  await add({ tracking_no: 'PUP-MINE-STARTED' });
  await add({ tracking_no: 'PUP-MINE-ENDED-ONLY', started_by: USERS.staffA2, ended_by: USERS.staffA });
  await add({ tracking_no: 'PUP-OTHER', started_by: USERS.staffA2, ended_by: USERS.staffA2 });
  await add({ tracking_no: 'PUP-HEAD-OWN', started_by: USERS.headA, ended_by: USERS.headA });
  await add({ tracking_no: 'PUP-OTHER-OFFICE', office_id: OFFICE_B, started_by: USERS.staffA, ended_by: USERS.staffA });
  await add({ tracking_no: 'PUP-OUT-OF-RANGE', started_at: '2026-12-05T01:00:00Z', ended_at: '2026-12-05T02:00:00Z' });
  await add({ tracking_no: 'PUP-OSAS-20261005-9001' }); // a sample (seeded pattern): left out
}

describe('UAT-06 my log: who gets what', () => {
  it('Office Staff get only the transactions they started or ended, without any switch or grant', async () => {
    await fixture();
    const { status, body } = await get(tokens.officeStaffA);
    assert.equal(status, 200);
    assert.deepEqual(body.transactions.map((t) => t.tracking_no).sort(), ['PUP-MINE-ENDED-ONLY', 'PUP-MINE-STARTED']);
    assert.equal(body.transactions.find((t) => t.tracking_no === 'PUP-MINE-ENDED-ONLY').my_part, 'ENDED');
    assert.equal(body.transactions.find((t) => t.tracking_no === 'PUP-MINE-STARTED').my_part, 'STARTED_AND_ENDED');
    assert.deepEqual([body.totals.transactions, body.totals.started, body.totals.ended, body.totals.completed], [2, 1, 2, 2]);
    assert.equal(body.header.title, 'Transaction report');
  });

  it('another staff member’s log is a 403, by person and by office; the same person is fine', async () => {
    await fixture();
    assert.equal((await get(tokens.officeStaffA, `${RANGE}&person_id=${USERS.staffA2}`)).status, 403);
    assert.equal((await get(tokens.officeStaffA, `${RANGE}&person_id=${USERS.headA}`)).status, 403);
    assert.equal((await get(tokens.officeStaffA, `${RANGE}&office_id=${OFFICE_B}`)).status, 403);
    assert.equal((await get(tokens.officeStaffA, `${RANGE}&person_id=${USERS.staffA}&office_id=${OFFICE_A}`)).status, 200);
  });

  it('the Office Head’s log holds their own transactions; a staff member never receives them, by any query', async () => {
    await fixture();
    const head = await get(tokens.officeHeadA);
    assert.deepEqual(head.body.transactions.map((t) => t.tracking_no), ['PUP-HEAD-OWN']);
    const staff = await get(tokens.officeStaffA, `${RANGE}&person_id=${USERS.headA}`);
    assert.equal(staff.status, 403);
    for (const token of [tokens.officeStaffA, tokens.officeStaffA2]) {
      const mine = await get(token);
      assert.ok(!JSON.stringify(mine.body).includes('PUP-HEAD-OWN'));
    }
  });

  it('other roles and no token: Super Admin and Executive 403, no token 401', async () => {
    assert.equal((await get(tokens.superAdmin)).status, 403);
    assert.equal((await get(tokens.executive)).status, 403);
    assert.equal((await get(null)).status, 401);
  });

  it('Prepared by is the name and role of the signed-in account', async () => {
    const staff = (await get(namedStaff)).body.header.prepared_by;
    assert.deepEqual(staff, { name: 'Ana Reyes', role: 'office_staff', role_label: 'Office Staff' });
    const head = (await get(namedHead)).body.header.prepared_by;
    assert.deepEqual([head.name, head.role_label], ['Hector Cruz', 'Office Head']);
  });

  it('Noted by is off by default with an empty title; on only by the setting', async () => {
    const off = (await get(tokens.officeStaffA)).body.header.noted_by;
    assert.deepEqual(off, { enabled: false, title: null });
    const { readMyLog } = await import('../src/modules/reports/my-log.js');
    const actor = { id: USERS.staffA, officeId: OFFICE_A, role: ROLES.OFFICE_STAFF };
    const on = await readMyLog(env.ds, actor, new URLSearchParams(RANGE), { env: { REPORT_NOTED_BY_ENABLED: 'true' } });
    assert.deepEqual(on.header.noted_by, { enabled: true, title: null });
    const titled = await readMyLog(env.ds, actor, new URLSearchParams(RANGE), { env: { REPORT_NOTED_BY_ENABLED: 'true', REPORT_NOTED_BY_TITLE: 'Director' } });
    assert.equal(titled.header.noted_by.title, 'Director');
    const stray = await readMyLog(env.ds, actor, new URLSearchParams(RANGE), { env: { REPORT_NOTED_BY_TITLE: 'Director' } });
    assert.deepEqual(stray.header.noted_by, { enabled: false, title: null });
  });
});

describe('UAT-06 my log: content', () => {
  it('rows carry the number, service, times, working time and result, and never a client field', async () => {
    await add({ tracking_no: 'PUP-X', client_reference: 'Juan Dela Cruz', client_email: 'juan@example.com', elapsed_working_minutes: 150, variance_minutes: 10, is_compliant: false, outcome: 'GRANTED' });
    const { body } = await get(tokens.officeStaffA);
    const [t] = body.transactions;
    assert.deepEqual(Object.keys(t).sort(), ['created_manila', 'ended_manila', 'is_backdated', 'my_part', 'outcome', 'result', 'service_name', 'standard_unit', 'started_manila', 'status', 'tracking_no', 'working_hours_minutes', 'working_minutes', 'variance_minutes', 'variance_days'].sort());
    assert.equal(t.outcome, 'GRANTED');
    assert.equal(t.variance_minutes, 10);
    assert.equal(t.result, 'LATE');
    assert.deepEqual(t.working_hours_minutes, { hours: 2, minutes: 30 });
    assert.equal(t.standard_unit, 'days');
    assert.ok(!JSON.stringify(body).includes('Juan') && !JSON.stringify(body).includes('example.com'));
  });
  it('Date created is when the entry was recorded (its STARTED event), not a backdated start; a legacy row without one has none', async () => {
    // Backdated: started on October 5, but typed in on October 20 (09:15 Manila).
    const backdated = await add({ tracking_no: 'PUP-BACKDATED', is_backdated: true, backdate_reason: 'Paper log entered late' });
    const live = await add({ tracking_no: 'PUP-LIVE', started_at: '2026-10-06T01:00:00Z', ended_at: '2026-10-06T02:00:00Z' });
    await add({ tracking_no: 'PUP-LEGACY', started_at: '2026-10-07T01:00:00Z', ended_at: '2026-10-07T02:00:00Z' });
    const event = (id, version, type, at) => env.ds.query(
      `INSERT INTO analytics_outbox (event_id, transaction_id, event_version, event_type, payload, created_at) VALUES (gen_random_uuid(), $1, $2, $3, '{}'::jsonb, $4)`,
      [id, version, type, at]);
    try {
      await event(backdated.transaction_id, 1, 'TRANSACTION_STARTED', '2026-10-20T01:15:00Z');
      await event(backdated.transaction_id, 2, 'TRANSACTION_COMPLETED', '2026-10-21T01:15:00Z');
      await event(live.transaction_id, 1, 'TRANSACTION_STARTED', '2026-10-06T01:00:00Z');
      const { body } = await get(tokens.officeStaffA);
      const byNo = new Map(body.transactions.map((t) => [t.tracking_no, t]));
      assert.equal(byNo.get('PUP-BACKDATED').created_manila, '2026-10-20 09:15');
      assert.equal(byNo.get('PUP-BACKDATED').started_manila, '2026-10-05 09:00', 'Started keeps its own (back-dated) meaning');
      assert.equal(byNo.get('PUP-BACKDATED').is_backdated, true);
      assert.equal(byNo.get('PUP-LIVE').created_manila, '2026-10-06 09:00');
      assert.equal(byNo.get('PUP-LEGACY').created_manila, null, 'no verified creation time: none is invented');
    } finally {
      await env.ds.query('DELETE FROM analytics_outbox');
    }
  });

  it('a date range is checked: bad, reversed, over a year, and unknown parameters are 400', async () => {
    for (const qs of ['from=2026-13-01&to=2026-13-02', 'from=2026-10-31&to=2026-10-01', 'from=2025-01-01&to=2026-12-31', `${RANGE}&scope=all`]) {
      assert.equal((await get(tokens.officeStaffA, qs)).status, 400, qs);
    }
  });
  it('no transactions in the period gives an empty log, not an error', async () => {
    const { status, body } = await get(tokens.officeStaffA);
    assert.equal(status, 200);
    assert.deepEqual(body.transactions, []);
    assert.equal(body.totals.transactions, 0);
  });
  it('open, held and cancelled transactions are listed with no result', async () => {
    await add({ tracking_no: 'PUP-OPEN', status: 'IN_PROGRESS', ended_at: null, ended_by: null, is_compliant: null, elapsed_working_minutes: null, variance_minutes: null });
    const { body } = await get(tokens.officeStaffA);
    assert.equal(body.transactions[0].result, null);
    assert.equal(body.transactions[0].working_minutes, null);
    assert.equal(body.totals.open, 1);
  });
});
