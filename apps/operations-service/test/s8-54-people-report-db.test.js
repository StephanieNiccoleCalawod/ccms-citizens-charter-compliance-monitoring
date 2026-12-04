import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { ROLES, setGrantGate } from 'ccms-shared';
import { readPeopleReport } from '../src/modules/reports/people.js';
import { GET } from '../src/app/api/reports/people/route.js';
import { OFFICE_A, OFFICE_B, USERS, call, insertTransaction, req, resetData, setupTestEnv, switchState, tokens } from './helpers.js';

let env;
before(async () => { env = await setupTestEnv(); await resetData(env.ds); });
after(async () => env?.teardown());
const query = (scope = 'all_staff', personId) => new URLSearchParams({ scope, office_id: OFFICE_A,
  from: '2026-10-01', to: '2026-10-31', ...(personId ? { person_id: personId } : {}) });

test('S8-54 SQL excludes reserved/provenance seeds, reconciles totals and hides former identities from Office Head', async () => {
  const former = randomUUID();
  let sequence = 1;
  const insert = (startedBy, minutes, held, over = {}) => insertTransaction(env.ds, {
    tracking_no: `PUP-OSAS-20261005-${String(sequence++).padStart(4, '0')}`,
    office_id: OFFICE_A, started_by: startedBy, status: 'COMPLETED', started_at: '2026-10-05T01:00:00Z',
    ended_at: '2026-10-05T02:00:00Z', elapsed_working_minutes: minutes, variance_minutes: minutes - 20,
    held_minutes: held, is_compliant: minutes <= 20, ...over,
  });
  const rated = await insert(USERS.staffA, 10, 2);
  await insert(USERS.staffA2, 30, 3);
  await insert(former, 20, 4);
  await insert(USERS.staffA, 1000, 0, { tracking_no: 'PUP-OSAS-20261005-9001' });
  const provenance = await insert(USERS.staffA, 500, 0);
  await insert(USERS.staffB, 10, 0, { office_id: OFFICE_B });
  await insert(USERS.staffA, 10, 0, { started_at: '2026-10-31T16:00:00Z', ended_at: '2026-11-01T02:00:00Z' });
  await env.ds.query(`INSERT INTO service_ratings (rating_id,transaction_id,rating_code,office_id,service_id,service_code,service_name,stars,rated_at)
    VALUES ($1,$2,'ABCDEFGHJKMN',$3,$4,'CODE','Service',4,now())`, [randomUUID(), rated.transaction_id, OFFICE_A, rated.service_id]);
  const runner = env.ds.createQueryRunner();
  await runner.connect(); await runner.startTransaction();
  try {
    // Exercise provenance matching without creating/importing seeded production data.
    await runner.query('CREATE TEMP TABLE seeded_transactions (transaction_id uuid) ON COMMIT DROP');
    await runner.query('INSERT INTO seeded_transactions VALUES ($1)', [provenance.transaction_id]);
    const db = { query: (sql, args) => runner.query(sql, args) };
    const actor = { id: USERS.headA, officeId: OFFICE_A, role: ROLES.OFFICE_HEAD };
    const roster = async () => [USERS.headA, USERS.staffA, USERS.staffA2].map((id) => ({ account_id: id, full_name: `Current ${id}` }));
    const all = await readPeopleReport(db, actor, query(), { roster });
    const office = await readPeopleReport(db, actor, query('office'), { roster });
    assert.equal(all.totals.handled, 3);
    assert.equal(all.excluded_seed_count, 2);
    assert.equal(all.totals.on_time, 2);
    assert.equal(all.totals.on_time_percent, 66.67);
    assert.equal(all.totals.median_working_minutes, 20);
    assert.equal(all.totals.paused_minutes, 9);
    assert.equal(all.totals.rating_average, 4);
    assert.deepEqual(all.totals, office.totals);
    assert.equal(all.items.reduce((sum, p) => sum + p.handled, 0), office.totals.handled);
    assert.equal(all.items.reduce((sum, p) => sum + p.paused_minutes, 0), office.totals.paused_minutes);
    assert.ok(all.items.some((p) => p.person_id === null && p.handled === 1));
    assert.equal(JSON.stringify(all).includes(former), false);
    const own = await readPeopleReport(db, { id: USERS.staffA, officeId: OFFICE_A, role: ROLES.OFFICE_STAFF }, query('person', USERS.staffA));
    assert.equal(own.totals.handled, 1);
    assert.equal(own.items.length, 1);
    assert.equal(own.items[0].person_id, USERS.staffA);
    assert.equal(own.excluded_seed_count, 2);
    assert.equal((await env.ds.query('SELECT count(*)::int AS n FROM transactions'))[0].n, 7);
    // Super Admin (no assigned office): explicit Whole office aggregates all offices in the date range, while named office / person stay strictly scoped.
    const superAdmin = { id: USERS.adminId, officeId: null, role: ROLES.SUPER_ADMIN };
    const adminRoster = async (id) => [USERS.headA, USERS.staffA, USERS.staffA2, USERS.staffB]
      .filter((accountId) => !id || (id === OFFICE_B ? accountId === USERS.staffB : accountId !== USERS.staffB))
      .map((account_id) => ({ account_id, full_name: `Current ${account_id}` }));
    const whole = await readPeopleReport(db, superAdmin,
      new URLSearchParams({ scope: 'office', whole_office: 'true', from: '2026-10-01', to: '2026-10-31' }), { roster: adminRoster });
    assert.equal(whole.office_id, null);
    assert.equal(whole.totals.handled, 4);
    assert.equal(whole.excluded_seed_count, 2);
    assert.equal(whole.items.reduce((sum, p) => sum + p.handled, 0), whole.totals.handled);
    assert.equal(whole.items.reduce((sum, p) => sum + p.paused_minutes, 0), whole.totals.paused_minutes);
    assert.equal(whole.items.filter((p) => p.person_id === null).length, 1);
    assert.equal(whole.items.find((p) => p.person_id === null).handled, 1);
    assert.equal(JSON.stringify(whole).includes(former), false);

    const adminOfficeB = await readPeopleReport(db, superAdmin,
      new URLSearchParams({ scope: 'office', office_id: OFFICE_B, from: '2026-10-01', to: '2026-10-31' }), { roster: adminRoster });
    assert.equal(adminOfficeB.office_id, OFFICE_B);
    assert.equal(adminOfficeB.totals.handled, 1);
    assert.equal(adminOfficeB.items.reduce((sum, p) => sum + p.handled, 0), 1);
    assert.ok(!adminOfficeB.items.some((p) => p.person_id === null));

    const adminPersonA = await readPeopleReport(db, superAdmin,
      new URLSearchParams({ scope: 'person', office_id: OFFICE_A, person_id: USERS.staffA, from: '2026-10-01', to: '2026-10-31' }), { roster });
    assert.equal(adminPersonA.office_id, OFFICE_A);
    assert.equal(adminPersonA.person_id, USERS.staffA);
    assert.equal(adminPersonA.totals.handled, 1);
    assert.equal(adminPersonA.items.length, 1);
    assert.equal(adminPersonA.items[0].person_id, USERS.staffA);

    const adminWrongOffice = await readPeopleReport(db, superAdmin,
      new URLSearchParams({ scope: 'person', office_id: OFFICE_A, person_id: USERS.staffB, from: '2026-10-01', to: '2026-10-31' }), { roster });
    assert.equal(adminWrongOffice.totals.handled, 0);
    assert.equal(adminWrongOffice.items[0].handled, 0);
  } finally { await runner.rollbackTransaction(); await runner.release(); }
});

test('S8-54 HTTP auth and staff switch enforce own-report access', async () => {
  const path = `/reports/people?${query('person', USERS.staffA)}`;
  assert.equal((await call(GET, req('GET', path))).status, 401);
  assert.equal((await call(GET, req('GET', path, { token: tokens.executive }))).status, 403);
  assert.equal((await call(GET, req('GET', path, { token: tokens.officeStaffA2 }))).status, 403);
  switchState.STAFF_VIEW_REPORTS = false;
  try { assert.equal((await call(GET, req('GET', path, { token: tokens.officeStaffA }))).status, 403); }
  finally { switchState.STAFF_VIEW_REPORTS = true; }
  const own = await call(GET, req('GET', path, { token: tokens.officeStaffA }));
  assert.equal(own.status, 200);
  assert.ok(own.body.items.every((p) => p.person_id === USERS.staffA));
});

test('Super Admin can generate Whole office and One person over HTTP; Executive and cross-office Office Head get 403', async () => {
  const rosters = new Map([
    [OFFICE_A, [
      { account_id: USERS.headA, role: ROLES.OFFICE_HEAD, full_name: 'Head A' },
      { account_id: USERS.staffA, role: ROLES.OFFICE_STAFF, full_name: 'Staff A' },
      { account_id: USERS.staffA2, role: ROLES.OFFICE_STAFF, full_name: 'Staff A2' },
    ]],
    [OFFICE_B, [{ account_id: USERS.staffB, role: ROLES.OFFICE_STAFF, full_name: 'Staff B' }]],
  ]);
  const identityServer = http.createServer((request, response) => {
    const u = new URL(request.url, 'http://127.0.0.1');
    response.setHeader('content-type', 'application/json');
    if (u.pathname === '/api/internal/office-accounts') {
      const items = u.searchParams.get('all_offices') === 'true'
        ? [...rosters.values()].flat() : rosters.get(u.searchParams.get('office_id')) ?? [];
      response.end(JSON.stringify({ items }));
      return;
    }
    const id = u.pathname.split('/').pop();
    const match = [...rosters.values()].flat().find((p) => p.account_id === id);
    response.statusCode = match ? 200 : 404;
    response.end(JSON.stringify(match ?? {}));
  });
  await new Promise((resolve) => identityServer.listen(0, '127.0.0.1', resolve));
  const oldIdentityUrl = process.env.IDENTITY_URL;
  process.env.IDENTITY_URL = `http://127.0.0.1:${identityServer.address().port}`;
  try {
    const whole = await call(GET, req('GET', '/reports/people?scope=office&whole_office=true&from=2026-10-01&to=2026-10-31', { token: tokens.superAdmin }));
    assert.equal(whole.status, 200);
    assert.equal(whole.body.office_id, null);
    assert.equal(whole.body.totals.handled, 5);
    assert.equal(whole.body.items.reduce((sum, p) => sum + p.handled, 0), whole.body.totals.handled);
    assert.equal(whole.body.items.reduce((sum, p) => sum + p.paused_minutes, 0), whole.body.totals.paused_minutes);
    const anonymous = whole.body.items.filter((p) => p.person_id === null);
    assert.equal(anonymous.length, 1);
    assert.equal(anonymous[0].handled, 1);
    assert.equal(anonymous[0].person_name, 'Other or former handlers');
    assert.ok(whole.body.items.some((p) => p.person_id === USERS.staffA && p.person_name === 'Staff A'));

    const staffList = await call(GET, req('GET', `/reports/people?${query('all_staff')}`, { token: tokens.superAdmin }));
    assert.equal(staffList.status, 200);
    assert.ok(staffList.body.items.some((p) => p.person_id === USERS.staffA && p.person_name === 'Staff A'));

    const onePerson = await call(GET, req('GET', `/reports/people?${query('person', USERS.staffA)}`, { token: tokens.superAdmin }));
    assert.equal(onePerson.status, 200);
    assert.equal(onePerson.body.office_id, OFFICE_A);
    assert.equal(onePerson.body.person_id, USERS.staffA);
    assert.equal(onePerson.body.items.length, 1);
    assert.equal(onePerson.body.items[0].person_id, USERS.staffA);
    assert.equal(onePerson.body.items[0].handled, 2);

    assert.equal((await call(GET, req('GET', '/reports/people?scope=office&from=2026-10-01&to=2026-10-31', { token: tokens.superAdmin }))).status, 400);
    assert.equal((await call(GET, req('GET', `/reports/people?scope=office&whole_office=true&office_id=${OFFICE_A}&from=2026-10-01&to=2026-10-31`, { token: tokens.superAdmin }))).status, 400);
    assert.equal((await call(GET, req('GET', `/reports/people?scope=person&office_id=${OFFICE_A}&from=2026-10-01&to=2026-10-31`, { token: tokens.superAdmin }))).status, 400);
    assert.equal((await call(GET, req('GET', `/reports/people?${query('all_staff')}`, { token: tokens.executive }))).status, 403);
    assert.equal((await call(GET, req('GET', '/reports/people?scope=office&whole_office=true&from=2026-10-01&to=2026-10-31', { token: tokens.executive }))).status, 403);

    assert.equal((await call(GET, req('GET', `/reports/people?${query('office')}`, { token: tokens.officeHeadA }))).status, 200);
    assert.equal((await call(GET, req('GET', `/reports/people?${query('office')}`, { token: tokens.officeHeadB }))).status, 403, 'another office');
    assert.equal((await call(GET, req('GET', '/reports/people?scope=office&whole_office=true&from=2026-10-01&to=2026-10-31', { token: tokens.officeHeadA }))).status, 403);
  } finally {
    if (oldIdentityUrl === undefined) delete process.env.IDENTITY_URL; else process.env.IDENTITY_URL = oldIdentityUrl;
    await new Promise((resolve) => identityServer.close(resolve));
  }
});

test('a granted "Reports per person" Office Staff member sees only their own report, never the office or other people', async () => {
  switchState.STAFF_VIEW_REPORTS = false;
  setGrantGate({ has: async (user, key) => user.id === USERS.staffA && key === 'REPORTS_PER_PERSON' });
  try {
    assert.equal((await call(GET, req('GET', `/reports/people?${query('person', USERS.staffA)}`, { token: tokens.officeStaffA }))).status, 200);
    assert.equal((await call(GET, req('GET', `/reports/people?${query('all_staff')}`, { token: tokens.officeStaffA }))).status, 403);
    assert.equal((await call(GET, req('GET', `/reports/people?${query('office')}`, { token: tokens.officeStaffA }))).status, 403);
    assert.equal((await call(GET, req('GET', `/reports/people?${query('person', USERS.headA)}`, { token: tokens.officeStaffA }))).status, 403);
  } finally { setGrantGate(null); switchState.STAFF_VIEW_REPORTS = true; }
});
