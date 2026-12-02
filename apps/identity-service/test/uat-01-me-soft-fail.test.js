import { strict as assert } from 'node:assert';
import { after, afterEach, before, describe, it } from 'node:test';
import { ROLES } from 'ccms-shared';
import { GET as meRoute } from '../src/app/api/me/route.js';
import { req, seedAccount, setupTestEnv, tokenFor } from './helpers.js';

// UAT-01: GET /me answered 500 on the hosted system. Its optional reads (last login, permission switches, extra access) depend on
// tables and columns that migrations add. When one is missing, /me must still answer 200 with the safe fallback and name the problem.
let env;
let ds;
let restore = [];
before(async () => {
  env = await setupTestEnv();
  ds = env.ds;
});
after(() => env?.cleanup());
afterEach(async () => {
  for (const sql of restore.reverse()) await ds.query(sql);
  restore = [];
});

const me = async (account) => meRoute(req('GET', '/me', { token: await tokenFor(account) }));
const breakIt = async (breakSql, restoreSql) => {
  await ds.query(breakSql);
  restore.push(restoreSql);
};

describe('UAT-01 /me keeps answering when an optional read fails', () => {
  it('healthy database: 200, no warnings field', async () => {
    const account = await seedAccount(ds, { role: ROLES.OFFICE_STAFF });
    const res = await me(account);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).warnings, undefined);
  });

  it('permission_switches.scope missing (migration not run): 200, every switch off, warning "switches"', async () => {
    const account = await seedAccount(ds, { role: ROLES.OFFICE_HEAD });
    await breakIt('ALTER TABLE permission_switches RENAME COLUMN scope TO scope_x', 'ALTER TABLE permission_switches RENAME COLUMN scope_x TO scope');
    const res = await me(account);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.warnings, ['switches']);
    assert.ok(body.what_i_can_do.length > 0, 'the role rules still come back');
    assert.ok(body.what_i_can_do.every((row) => row.switch_on !== true), 'no switch is reported on');
  });

  it('account_permission_grants missing (AccessRequests migration not run): 200, no extra access, warning "extra_access"', async () => {
    const account = await seedAccount(ds, { role: ROLES.OFFICE_STAFF });
    await breakIt('ALTER TABLE account_permission_grants RENAME TO account_permission_grants_x', 'ALTER TABLE account_permission_grants_x RENAME TO account_permission_grants');
    const res = await me(account);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.extra_access, []);
    assert.deepEqual(body.warnings, ['extra_access']);
  });

  it('account_last_login missing: 200, last_login_at null, warning "last_login"', async () => {
    const account = await seedAccount(ds, { role: ROLES.EXECUTIVE });
    await breakIt('ALTER TABLE account_last_login RENAME TO account_last_login_x', 'ALTER TABLE account_last_login_x RENAME TO account_last_login');
    const res = await me(account);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.account.last_login_at, null);
    assert.deepEqual(body.warnings, ['last_login']);
  });

  it('Super Admin and Executive never read grants, so a missing grants table does not touch them', async () => {
    const account = await seedAccount(ds, { role: ROLES.SUPER_ADMIN });
    await breakIt('ALTER TABLE account_permission_grants RENAME TO account_permission_grants_x', 'ALTER TABLE account_permission_grants_x RENAME TO account_permission_grants');
    const body = await (await me(account)).json();
    assert.equal(body.warnings, undefined);
  });

  it('an inactive or unknown account is still refused (401), not softened', async () => {
    const account = await seedAccount(ds, { role: ROLES.OFFICE_STAFF });
    await ds.query('UPDATE accounts SET is_active = false WHERE account_id = $1', [account.accountId]);
    const res = await me(account);
    assert.equal(res.status, 401);
  });

  it('the log line names the part and carries no value', async () => {
    const account = await seedAccount(ds, { role: ROLES.OFFICE_STAFF });
    await breakIt('ALTER TABLE account_permission_grants RENAME TO account_permission_grants_x', 'ALTER TABLE account_permission_grants_x RENAME TO account_permission_grants');
    const lines = [];
    const original = console.error;
    console.error = (...args) => lines.push(args.join(' '));
    try { await me(account); } finally { console.error = original; }
    assert.ok(lines.some((l) => l.includes('/me extra_access unavailable')), lines.join('\n'));
    assert.ok(lines.every((l) => !l.includes(account.email ?? '@@none@@')));
  });
});
