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
    assert.equal(body.header.title, 'Transaction Report');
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
    await add({ tracking_no: 'PUP-X', client_reference: 'Juan Dela Cruz', client_email: 'juan@example.com', elapsed_working_minutes: 150, variance_minutes: 10, is_compliant: false });
    const { body } = await get(tokens.officeStaffA);
    const [t] = body.transactions;
    assert.deepEqual(Object.keys(t).sort(), ['ended_manila', 'my_part', 'result', 'service_name', 'standard_unit', 'started_manila', 'status', 'tracking_no', 'working_hours_minutes', 'working_minutes', 'variance_minutes', 'variance_days'].sort());
    assert.equal(t.variance_minutes, 10);
    assert.equal(t.result, 'LATE');
    assert.deepEqual(t.working_hours_minutes, { hours: 2, minutes: 30 });
    assert.equal(t.standard_unit, 'days');
    assert.ok(!JSON.stringify(body).includes('Juan') && !JSON.stringify(body).includes('example.com'));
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
