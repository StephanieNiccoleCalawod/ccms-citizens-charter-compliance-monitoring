// P1: an Office Staff member granted "Export reports to CSV" can reach a published report of their own office (list, report, CSV) even
// with the switch off. #22: the per-staff KPI answer carries each staff name, added by the server, for the own office only.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { setGrantGate } from 'ccms-shared';
import { GET as listRoute } from '../src/app/api/reports/route.js';
import { GET as oneRoute } from '../src/app/api/reports/[id]/route.js';
import { GET as csvRoute } from '../src/app/api/reports/[id]/export.csv/route.js';
import { withStaffNames } from '../src/modules/analytics/staff-names.js';
import { OFFICE_A, OFFICE_B, USERS, call, req, setupTestEnv, switchState, tokens } from './helpers.js';

let env;
before(async () => { env = await setupTestEnv(); });
after(async () => { setGrantGate(null); await env?.teardown(); });
const granted = new Set();
beforeEach(async () => {
  await env.ds.query('DELETE FROM reports');
  switchState.STAFF_VIEW_REPORTS = false;
  granted.clear();
  setGrantGate({ has: async (user, key) => granted.has(`${user.id}:${key}`) });
});

async function insert(officeId, status, day) {
  const id = randomUUID();
  await env.ds.query(
    `INSERT INTO reports (report_id, office_id, office_name, period_type, period_from, period_to, version, status, figures, generated_by, published_by, published_by_name, published_at)
     VALUES ($1,$2,'Office','custom',$3,$3,1,$4,'{"services":[],"total":{}}'::jsonb,$5,$6,$7,$8)`,
    [id, officeId, day, status, USERS.headA, status === 'DRAFT' ? null : USERS.headA, status === 'DRAFT' ? null : 'Head Person', status === 'DRAFT' ? null : new Date().toISOString()]);
  return id;
}
const list = (token) => call(listRoute, req('GET', '/reports', { token }));
const one = (token, id) => call(oneRoute, req('GET', `/reports/${id}`, { token }), { params: { id } });
const csv = async (token, id) => (await csvRoute(req('GET', `/reports/${id}/export.csv`, { token }), { params: { id } })).status;

describe('P1 granted CSV export reaches a report', () => {
  it('without the grant and with the switch off: still 403', async () => {
    const id = await insert(OFFICE_A, 'PUBLISHED', '2026-10-01');
    assert.equal((await list(tokens.officeStaffA)).status, 403);
    assert.equal((await one(tokens.officeStaffA, id)).status, 403);
    assert.equal(await csv(tokens.officeStaffA, id), 403);
  });

  it('with the EXPORT_CSV grant and the switch off: list, report and CSV open, own office and published only', async () => {
    const mine = await insert(OFFICE_A, 'PUBLISHED', '2026-10-01');
    const draft = await insert(OFFICE_A, 'DRAFT', '2026-11-01');
    const other = await insert(OFFICE_B, 'PUBLISHED', '2026-10-02');
    granted.add(`${USERS.staffA}:EXPORT_CSV`);
    const l = await list(tokens.officeStaffA);
    assert.equal(l.status, 200);
    assert.deepEqual(l.body.items.map((r) => r.report_id), [mine]);
    assert.equal((await one(tokens.officeStaffA, mine)).status, 200);
    assert.ok(!('published_by_name' in (await one(tokens.officeStaffA, mine)).body));
    assert.equal((await one(tokens.officeStaffA, draft)).status, 404);
    assert.equal((await one(tokens.officeStaffA, other)).status, 404);
    assert.equal(await csv(tokens.officeStaffA, mine), 200);
    assert.equal(await csv(tokens.officeStaffA, other), 404);
  });

  it('another grant (Reports per person) does not open the report list', async () => {
    granted.add(`${USERS.staffA}:REPORTS_PER_PERSON`);
    assert.equal((await list(tokens.officeStaffA)).status, 403);
  });

  it('the grant is for the person who holds it', async () => {
    const id = await insert(OFFICE_A, 'PUBLISHED', '2026-10-01');
    granted.add(`${randomUUID()}:EXPORT_CSV`);
    assert.equal(await csv(tokens.officeStaffA, id), 403);
  });
});

describe('#22 staff names in the KPI answer', () => {
  const env1 = { IDENTITY_URL: 'https://identity.test', SERVICE_KEY: 'k' };
  const groups = [{ user_id: 'u1', received: 2 }, { user_id: 'u2', received: 1 }, { user_id: 'gone', received: 1 }];

  it('one office: one call, only that office\'s accounts, name added and nothing else', async () => {
    const calls = [];
    const fetchImpl = async (url, o) => {
      calls.push([url, o.headers['x-service-key']]);
      return Response.json({ items: [{ account_id: 'u1', role: 'office_staff', full_name: 'Ana Reyes', position: 'Clerk', email: 'x' }, { account_id: 'u2', role: 'office_head', full_name: '  Ben Cruz ' }] });
    };
    const out = await withStaffNames(groups, { officeId: OFFICE_A, actor: { role: 'office_head' }, env: env1, fetchImpl });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], `https://identity.test/api/internal/office-accounts?office_id=${OFFICE_A}`);
    assert.equal(calls[0][1], 'k');
    assert.deepEqual(out.map((g) => g.staff_name), ['Ana Reyes', 'Ben Cruz', undefined]);
    assert.ok(out.every((g) => !('email' in g) && !('position' in g)));
    assert.equal(groups[0].staff_name, undefined, 'the input is not changed');
  });

  it('all offices (Super Admin): one lookup per staff id', async () => {
    const urls = [];
    const fetchImpl = async (url) => { urls.push(url); return url.endsWith('/gone') ? new Response('{}', { status: 404 }) : Response.json({ full_name: `Name ${url.split('/').pop()}` }); };
    const out = await withStaffNames(groups, { officeId: null, actor: { role: 'super_admin' }, env: env1, fetchImpl });
    assert.equal(urls.length, 3);
    assert.deepEqual(out.map((g) => g.staff_name), ['Name u1', 'Name u2', undefined]);
  });

  it('Identity down, no URL, or the Executive: the answer is unchanged and never fails', async () => {
    const down = async () => { throw new Error('offline'); };
    assert.deepEqual(await withStaffNames(groups, { officeId: OFFICE_A, actor: { role: 'office_head' }, env: env1, fetchImpl: down }), groups);
    assert.deepEqual(await withStaffNames(groups, { officeId: OFFICE_A, actor: { role: 'office_head' }, env: {}, fetchImpl: down }), groups);
    assert.deepEqual(await withStaffNames(groups, { officeId: OFFICE_A, actor: { role: 'executive' }, env: env1, fetchImpl: async () => Response.json({ items: [{ account_id: 'u1', full_name: 'Ana' }] }) }), groups);
  });

  it('a name that is empty or too long is ignored', async () => {
    const fetchImpl = async () => Response.json({ items: [{ account_id: 'u1', full_name: '   ' }, { account_id: 'u2', full_name: 'x'.repeat(201) }] });
    assert.deepEqual(await withStaffNames(groups, { officeId: OFFICE_A, actor: { role: 'office_head' }, env: env1, fetchImpl }), groups);
  });
});
