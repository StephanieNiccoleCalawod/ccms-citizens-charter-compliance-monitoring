// #22 (BE 2): the KPI answer per staff member carries the person's name, read from Identity, so the screen need not show "Staff member".
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { withStaffNames } from '../src/modules/analytics/staff-names.js';
import { OFFICE_A } from './helpers.js';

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
