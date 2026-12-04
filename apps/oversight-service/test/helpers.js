// Shared test setup (not a test file): a database with the roles and grants, tokens and request helpers.
import { randomUUID } from 'node:crypto';
import { ROLES, setDataSource, setDefaultVerifier, setGrantGate } from 'ccms-shared';
import { createTestDatabase, createTestKeys } from 'ccms-shared/testing';
import { afterSync } from '../src/lib/after-sync.js';
import { entities } from '../src/lib/entities/index.js';
import { setSwitchGate } from '../src/lib/switches.js';

export const SERVICE_KEY = 'test-service-key-0123456789';
export const TEST_ROLE_PASSWORD = 'test-oversight-role-password';
export const OFFICE_A = randomUUID();
export const OFFICE_B = randomUUID();
export const USERS = { adminId: randomUUID(), headA: randomUUID(), staffA: randomUUID(), headB: randomUUID(), execId: randomUUID() };

export const tokens = {};

// CC056: a stand-in for the Identity switches (all off, the production default). Tests turn one on to check the staff views.
export const switchState = { STAFF_BACKDATE: false, STAFF_HOLD_RESUME: false, STAFF_VIEW_COMPLAINTS: false, STAFF_VIEW_REPORTS: false };
const isSwitchOn = (key, officeId) => {
  const val = switchState[key];
  if (typeof val === 'boolean') return val;
  if (val instanceof Set) return val.has(String(officeId ?? '').toLowerCase());
  if (Array.isArray(val)) return val.map((id) => String(id).toLowerCase()).includes(String(officeId ?? '').toLowerCase());
  return false;
};
export const fakeGate = {
  all: async (officeId) => Object.fromEntries(Object.keys(switchState).map((k) => [k, isSwitchOn(k, officeId)])),
  isEnabledForOffice: async (key, officeId) => isSwitchOn(key, officeId),
  reset() {},
};

// S8-52: a stand-in for the Identity grant gate. Tests add { accountId, officeId, key } to grant one person an active
// permission; hasGrant only answers true for that person in that office (a grant never crosses offices).
export const grantState = [];
export const fakeGrantGate = {
  has: async (user, key) => grantState.some((g) => String(g.accountId).toLowerCase() === String(user?.id).toLowerCase()
    && String(g.officeId ?? '').toLowerCase() === String(user?.officeId ?? '').toLowerCase() && g.key === key),
  reset() {},
};

export async function setupTestEnv() {
  setSwitchGate(fakeGate);
  setGrantGate(fakeGrantGate);
  process.env.SERVICE_KEY = SERVICE_KEY;
  process.env.LOGS_WRITER_PASSWORD = TEST_ROLE_PASSWORD;
  process.env.OVERSIGHT_APP_PASSWORD = TEST_ROLE_PASSWORD;
  const keys = await createTestKeys();
  setDefaultVerifier(keys.verifier);
  const testDb = await createTestDatabase({ entities, afterSync });
  setDataSource(testDb.dataSource);
  Object.assign(tokens, {
    superAdmin: await keys.signToken({ sub: USERS.adminId, role: ROLES.SUPER_ADMIN, full_name: 'Sam Admin' }),
    executive: await keys.signToken({ sub: USERS.execId, role: ROLES.EXECUTIVE }),
    officeHeadA: await keys.signToken({ sub: USERS.headA, role: ROLES.OFFICE_HEAD, office_id: OFFICE_A, full_name: 'Alex Head' }),
    officeStaffA: await keys.signToken({ sub: USERS.staffA, role: ROLES.OFFICE_STAFF, office_id: OFFICE_A }),
    officeHeadB: await keys.signToken({ sub: USERS.headB, role: ROLES.OFFICE_HEAD, office_id: OFFICE_B }),
  });
  return {
    ds: testDb.dataSource,
    url: testDb.url,
    tokens,
    async teardown() {
      setSwitchGate(null);
      setGrantGate(null);
      setDataSource(null);
      await testDb.drop();
    },
  };
}

/** A URL for a real password-authenticated restricted role in the isolated test database. */
export function roleUrl(databaseUrl, role, password = TEST_ROLE_PASSWORD) {
  const url = new URL(databaseUrl);
  url.username = role;
  url.password = password;
  return url.toString();
}

export const req = (method, path, { token, body, headers, key, raw } = {}) =>
  new Request(`http://localhost/api${path}`, {
    method,
    headers: {
      ...(body !== undefined || raw !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(key ? { 'x-service-key': key } : {}),
      ...headers,
    },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });

/** Calls a route handler and returns { status, body, headers }. */
export async function call(handler, request, context) {
  const response = await handler(request, context);
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
}

/** A valid audit event as recordAudit (ccms-shared) sends it. */
export function event(overrides = {}) {
  return {
    audit_id: randomUUID(),
    actor_user_id: USERS.adminId,
    actor_role: 'super_admin',
    action: 'OFFICE_CREATED',
    entity_type: 'office',
    entity_id: randomUUID(),
    office_id: OFFICE_A,
    before_value: null,
    after_value: { office_code: 'PUP-OSAS' },
    ip_address: '203.0.113.5',
    occurred_at: '2026-10-06T02:00:00.000Z',
    ...overrides,
  };
}
