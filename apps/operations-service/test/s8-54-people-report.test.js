import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ROLES } from 'ccms-shared';
import { fetchOfficePeople, parsePeopleReport, readPeopleReport } from '../src/modules/reports/people.js';

const office = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const person = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const user = { id: person, officeId: office, role: ROLES.OFFICE_STAFF };
const adminUser = { id: '99999999-9999-4999-8999-999999999999', officeId: null, role: ROLES.SUPER_ADMIN };
const query = (over = {}) => new URLSearchParams({ office_id: office, from: '2026-10-01', to: '2026-10-31', ...over });
test('S8-54 D-AC-6 denies Executive, cross-office, whole_office for non-admins, and other-person staff reports', () => {
  for (const [actor, params] of [[{ ...user, role: ROLES.EXECUTIVE }, query()], [user, query({ office_id: other })],
    [user, query({ scope: 'all_staff' })], [user, query({ scope: 'office' })], [user, query({ person_id: other })],
    [{ ...user, role: ROLES.OFFICE_HEAD }, query({ office_id: other })],
    [{ ...user, role: ROLES.OFFICE_HEAD }, new URLSearchParams({ scope: 'office', whole_office: 'true', from: '2026-10-01', to: '2026-10-31' })],
    [user, new URLSearchParams({ scope: 'person', whole_office: 'true', from: '2026-10-01', to: '2026-10-31' })],
    [{ ...user, role: ROLES.EXECUTIVE }, new URLSearchParams({ scope: 'office', whole_office: 'true', from: '2026-10-01', to: '2026-10-31' })]]) {
    assert.throws(() => parsePeopleReport(params, actor), (e) => e.status === 403);
  }
  assert.equal(parsePeopleReport(query(), user).personId, person);
  assert.throws(() => parsePeopleReport(query({ scope: 'person' }), { ...user, role: ROLES.OFFICE_HEAD }), (e) => e.status === 400);
});
test('Super Admin requires explicit scope targets and never silently broadens access on missing selections', () => {
  assert.deepEqual(parsePeopleReport(new URLSearchParams({ scope: 'office', whole_office: 'true', from: '2026-10-01', to: '2026-10-31' }), adminUser),
    { scope: 'office', officeId: null, personId: null, from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(parsePeopleReport(new URLSearchParams({ scope: 'office', office_id: other, from: '2026-10-01', to: '2026-10-31' }), adminUser),
    { scope: 'office', officeId: other, personId: null, from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(parsePeopleReport(new URLSearchParams({ scope: 'all_staff', office_id: other, from: '2026-10-01', to: '2026-10-31' }), adminUser),
    { scope: 'all_staff', officeId: other, personId: null, from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(parsePeopleReport(new URLSearchParams({ scope: 'person', office_id: other, person_id: person, from: '2026-10-01', to: '2026-10-31' }), adminUser),
    { scope: 'person', officeId: other, personId: person, from: '2026-10-01', to: '2026-10-31' });

  for (const invalid of [
    { from: '2026-10-01', to: '2026-10-31' },
    { scope: 'office', from: '2026-10-01', to: '2026-10-31' },
    { scope: 'office', whole_office: 'true', office_id: other, from: '2026-10-01', to: '2026-10-31' },
    { scope: 'office', whole_office: 'false', from: '2026-10-01', to: '2026-10-31' },
    { scope: 'office', whole_office: 'true', person_id: person, from: '2026-10-01', to: '2026-10-31' },
    { scope: 'all_staff', from: '2026-10-01', to: '2026-10-31' },
    { scope: 'all_staff', whole_office: 'true', office_id: other, from: '2026-10-01', to: '2026-10-31' },
    { scope: 'person', office_id: other, from: '2026-10-01', to: '2026-10-31' },
    { scope: 'person', person_id: person, from: '2026-10-01', to: '2026-10-31' },
    { scope: 'person', whole_office: 'true', person_id: person, from: '2026-10-01', to: '2026-10-31' },
  ]) {
    assert.throws(() => parsePeopleReport(new URLSearchParams(invalid), adminUser), (e) => e.status === 400);
  }
  // An Office Head or Office Staff can never leave their own office - their own office fills in instead, never all offices.
  assert.equal(parsePeopleReport(new URLSearchParams({ from: '2026-10-01', to: '2026-10-31', scope: 'office' }), { ...user, role: ROLES.OFFICE_HEAD }).officeId, office);
  assert.equal(parsePeopleReport(new URLSearchParams({ from: '2026-10-01', to: '2026-10-31' }), user).officeId, office);
});
test('Super Admin office-scope reads pass explicit office filter (or null for Whole office) without calling roster', async () => {
  const seen = [];
  const db = { query: async (_sql, args) => { seen.push(args); return [{ is_total: true, handled: 3 }]; } };
  const whole = await readPeopleReport(db, adminUser, new URLSearchParams({ scope: 'office', whole_office: 'true', from: '2026-10-01', to: '2026-10-31' }), {
    roster: () => assert.fail('Super Admin office scope must not request office roster'),
  });
  const named = await readPeopleReport(db, adminUser, new URLSearchParams({ scope: 'office', office_id: other, from: '2026-10-01', to: '2026-10-31' }), {
    roster: () => assert.fail('Super Admin single-office summary must not request office roster'),
  });
  assert.equal(seen[0][0], null);
  assert.equal(seen[1][0], other);
  assert.equal(whole.office_id, null);
  assert.deepEqual(whole.items, []);
  assert.equal(named.office_id, other);
  assert.deepEqual(named.items, []);
});
test('S8-54 strict real dates and scope prevent silently broader filters', () => {
  for (const over of [{ from: '2026-02-30' }, { from: '0000-01-01' }, { from: '2026-11-01' }, { scope: 'everyone' }, { seeded: 'true' }]) {
    assert.throws(() => parsePeopleReport(query(over), user), (e) => e.status === 400);
  }
  assert.equal(parsePeopleReport(new URLSearchParams(), user, new Date('2026-11-23T16:05:00Z')).from, '2026-11-24');
});
test('S8-54 Office Head cannot request someone outside current office membership', async () => {
  await assert.rejects(readPeopleReport({ query: () => assert.fail('No database read before authorization') },
    { ...user, role: ROLES.OFFICE_HEAD }, query({ scope: 'person', person_id: other }), { roster: async () => [] }), (e) => e.status === 403);
});
test('S8-54 staff query is restricted in SQL and never requests the office roster', async () => {
  const response = await readPeopleReport({ query: async (_sql, args) => {
    assert.equal(args[0], office); assert.equal(args[3], person); assert.equal(args[4], null);
    assert.equal(args[2], '2026-10-31T16:00:00.000Z');
    return [{ is_total: true, handled: 0, excluded_seed_count: 2 }];
  } }, user, query(), { roster: () => assert.fail('Staff must not fetch other people') });
  assert.equal(response.items[0].person_id, person);
  assert.equal(response.items[0].linked_complaints, null);
  assert.equal(response.excluded_seed_count, 2);
  assert.equal(response.note, 'Sample transactions are excluded from these figures.');
});
test('S8-54 membership lookup fails closed on an unavailable or malformed Identity roster', async () => {
  const oldUrl = process.env.IDENTITY_URL, oldKey = process.env.SERVICE_KEY;
  process.env.IDENTITY_URL = 'http://identity/api'; process.env.SERVICE_KEY = 'test';
  try {
    for (const fetcher of [async () => new Response('{}', { status: 503 }), async () => new Response('{"items":[{}]}')]) {
      await assert.rejects(fetchOfficePeople(office, { fetcher }), (e) => e.code === 'REPORT_MEMBERSHIP_UNAVAILABLE');
    }
  } finally {
    if (oldUrl === undefined) delete process.env.IDENTITY_URL; else process.env.IDENTITY_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SERVICE_KEY; else process.env.SERVICE_KEY = oldKey;
  }
});

test('S8-54 complaints linked by tracking number are counted per person, and the total matches', async () => {
  const head = { ...user, role: ROLES.OFFICE_HEAD };
  const a = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const sqls = [];
  const db = { query: async (sql, args) => {
    sqls.push(sql);
    if (/upper\(t\.tracking_no\)=ANY/.test(sql)) {
      assert.deepEqual([...args[4]].sort(), ['T-1', 'T-2']);
      return [{ started_by: person, tracking_no: 'T-1' }, { started_by: person, tracking_no: 'T-2' }, { started_by: a, tracking_no: 'T-2' }];
    }
    return [{ is_total: true, handled: 3 }, { is_total: false, person_id: person, handled: 2 }, { is_total: false, person_id: a, handled: 1 }];
  } };
  const out = await readPeopleReport(db, head, query({ scope: 'all_staff' }), { roster: async () => [{ account_id: person, full_name: 'Ana' }, { account_id: a, full_name: 'Ben' }],
    complaintCounts: async () => new Map([['T-1', 1], ['T-2', 2]]) });
  const by = Object.fromEntries(out.items.map((i) => [i.person_name, i.linked_complaints]));
  assert.deepEqual(by, { Ana: 3, Ben: 2 });
  assert.equal(out.totals.linked_complaints, 5);
  assert.match(out.attribution.complaints, /counted by Oversight/);
});

test('S8-54 when Oversight cannot be asked the figure is null, never zero, and the note says so', async () => {
  const out = await readPeopleReport({ query: async () => [{ is_total: true, handled: 0 }] }, user, query(), { complaintCounts: async () => null });
  assert.equal(out.items[0].linked_complaints, null);
  assert.equal(out.totals.linked_complaints, null);
  assert.match(out.attribution.complaints, /not available/);
});

test('S8-54 the complaint count call is not made without OVERSIGHT_SERVICE_URL and the service key, and failures give null', async () => {
  const { fetchComplaintCounts } = await import('../src/modules/reports/people.js');
  assert.equal(await fetchComplaintCounts(office, { env: {}, fetcher: () => assert.fail('no call') }), null);
  const env = { OVERSIGHT_SERVICE_URL: 'http://oversight', SERVICE_KEY: 'k' };
  assert.equal(await fetchComplaintCounts(office, { env, fetcher: async () => new Response('{}', { status: 503 }) }), null);
  assert.equal(await fetchComplaintCounts(office, { env, fetcher: async () => { throw new Error('down'); } }), null);
  assert.equal(await fetchComplaintCounts(office, { env, fetcher: async () => new Response('{"items":[{"tracking_no":"x"}]}') }), null);
  const ok = await fetchComplaintCounts(office, { env, fetcher: async (url, init) => { assert.match(url, /\/internal\/complaint-links\?office_id=/); assert.equal(init.headers['x-service-key'], 'k'); return new Response('{"items":[{"tracking_no":"t-1","count":2}]}'); } });
  assert.equal(ok.get('T-1'), 2);
});
