import { setAuthorizationClient } from '../src/modules/transaction/write-access.js';
// Shared test setup (not a test file): a database, a fake Core, tokens and request helpers.
import { setSwitchGate } from '../src/modules/transaction/switches.js';
import { randomUUID } from 'node:crypto';
import { ROLES, setDataSource, setDefaultVerifier } from 'ccms-shared';
import { createTestDatabase, createTestKeys } from 'ccms-shared/testing';
import { afterSync } from '../src/lib/after-sync.js';
import { entities } from '../src/lib/entities/index.js';
import { at, startFakeCore } from './fake-core.js';

export const SERVICE_KEY = 'test-service-key-0123456789';
export const OFFICE_A = randomUUID();
export const OFFICE_B = randomUUID();
export const USERS = {
  adminId: randomUUID(),
  headA: randomUUID(),
  staffA: randomUUID(),
  staffA2: randomUUID(),
  headB: randomUUID(),
  staffB: randomUUID(),
  execId: randomUUID(),
};

export const tokens = { superAdmin: null, executive: null, officeHeadA: null, officeStaffA: null, officeStaffA2: null, officeHeadB: null, officeStaffB: null };

// CC056: a stand-in for the Identity switches so staff tests can turn a switch on or off. All on by default, which is what the
// pre-CC056 staff tests assume; test/cc056-switches.test.js turns them off.
export const switchState = { STAFF_BACKDATE: true, STAFF_HOLD_RESUME: true, STAFF_VIEW_COMPLAINTS: true, STAFF_VIEW_REPORTS: true };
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

export async function setupTestEnv() {
  const accountStates = new Map([
    [USERS.adminId, { active: true, role: ROLES.SUPER_ADMIN, office_id: null }],
    [USERS.execId, { active: true, role: ROLES.EXECUTIVE, office_id: null }],
    ...[[USERS.headA, ROLES.OFFICE_HEAD, OFFICE_A], [USERS.staffA, ROLES.OFFICE_STAFF, OFFICE_A], [USERS.staffA2, ROLES.OFFICE_STAFF, OFFICE_A], [USERS.headB, ROLES.OFFICE_HEAD, OFFICE_B], [USERS.staffB, ROLES.OFFICE_STAFF, OFFICE_B]].map(([id, role, office_id]) => [id, { active: true, role, office_id }]),
  ]);
  setAuthorizationClient({ authorizationOf: async (id) => accountStates.get(id) ?? { active: false } });
  setSwitchGate(fakeGate);
  process.env.SERVICE_KEY = SERVICE_KEY;
  delete process.env.LOGS_SERVICE_URL;
  const core = await startFakeCore({ serviceKey: SERVICE_KEY });
  process.env.CORE_URL = core.url;
  // Existing transaction scenarios deliberately use enabled offices; S8-53 tests cover default-off denial separately.
  core.addOffice({ office_id: OFFICE_A, office_code: 'PUP-OSAS', office_name: 'Student Affairs', allow_backdated_transactions: true });
  core.addOffice({ office_id: OFFICE_B, office_code: 'PUP-ACAD', office_name: 'Academic Affairs', allow_backdated_transactions: true });
  const keys = await createTestKeys();
  setDefaultVerifier(keys.verifier);
  const testDb = await createTestDatabase({ entities, afterSync });
  setDataSource(testDb.dataSource);
  Object.assign(tokens, {
    superAdmin: await keys.signToken({ sub: USERS.adminId, role: ROLES.SUPER_ADMIN, full_name: 'Sam Admin' }),
    executive: await keys.signToken({ sub: USERS.execId, role: ROLES.EXECUTIVE }),
    officeHeadA: await keys.signToken({ sub: USERS.headA, role: ROLES.OFFICE_HEAD, office_id: OFFICE_A }),
    officeStaffA: await keys.signToken({ sub: USERS.staffA, role: ROLES.OFFICE_STAFF, office_id: OFFICE_A }),
    officeStaffA2: await keys.signToken({ sub: USERS.staffA2, role: ROLES.OFFICE_STAFF, office_id: OFFICE_A }),
    officeHeadB: await keys.signToken({ sub: USERS.headB, role: ROLES.OFFICE_HEAD, office_id: OFFICE_B }),
    officeStaffB: await keys.signToken({ sub: USERS.staffB, role: ROLES.OFFICE_STAFF, office_id: OFFICE_B }),
  });
  return {
    ds: testDb.dataSource,
    accountStates,
    core,
    keys,
    tokens,
    async teardown() {
      setAuthorizationClient(null);
      setSwitchGate(null);
      setDataSource(null);
      await testDb.drop();
      await core.close();
      delete process.env.CORE_URL;
    },
  };
}

export const req = (method, path, { token, body, headers, key } = {}) =>
  new Request(`http://localhost/api${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(key ? { 'x-service-key': key } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

export const ctx = (id, extra = {}) => ({ params: Promise.resolve({ id, ...extra }) });

/** Calls a route handler and returns { status, body, headers }. */
export async function call(handler, request, context) {
  const response = await handler(request, context);
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
}

/** CC044: a Student/Alumni Start must carry a registry choice. Tests not about the registry use the manual path. */
export const NOT_IN_REGISTRY = Object.freeze({ registry_not_found: true, registry_miss_reason: 'NEW_ENROLLEE' });

export const SERVICE_A = randomUUID();
export const SERVICE_B = randomUUID();

/** Registers the standard test services in the fake Core: A (office A, 3 working days), B (office B, 1 hour). */
export function seedCoreServices(core) {
  core.addService({
    service_id: SERVICE_A,
    office_id: OFFICE_A,
    office_code: 'PUP-OSAS',
    service_code: 'PUP-OSAS-TOR-001',
    service_name: 'Transcript of Records',
    classification: 'COMPLEX',
    standards: [{ from: '2025-01-01', to: null, standard_id: randomUUID(), days: 3, hours: 0, minutes: 0 }],
  });
  core.addService({
    service_id: SERVICE_B,
    office_id: OFFICE_B,
    office_code: 'PUP-ACAD',
    service_code: 'PUP-ACAD-ENR-001',
    service_name: 'Enrollment Slip',
    classification: 'SIMPLE',
    standards: [{ from: '2025-01-01', to: null, standard_id: randomUUID(), days: 0, hours: 1, minutes: 0 }],
  });
}

export const resetData = async (ds) => {
  await ds.query('DELETE FROM transaction_emails'); // CC049 rows reference transactions
  await ds.query('DELETE FROM service_ratings'); // CC057 rows reference transactions
  await ds.query('DELETE FROM transaction_receipts'); // CC045 rows reference transactions
  await ds.query('DELETE FROM transactions');
  await ds.query('DELETE FROM transaction_write_requests');
  await ds.query("DELETE FROM rate_limit_hits WHERE key LIKE 'transaction-write:%'");
  await ds.query('DELETE FROM tracking_sequences');
  await ds.query('DELETE FROM counters');
  await ds.query('DELETE FROM audit_outbox');
  await ds.query('DELETE FROM analytics_outbox');
  await ds.query('UPDATE transaction_settings SET hold_enabled = false, counters_enabled = false, auto_close_days_simple = NULL, auto_close_days_complex = NULL, auto_close_days_highly_technical = NULL, version = 1');
};

export { at };

let trackingCounter = 0;

/**
 * Inserts a transaction row directly (for tests that need exact times, results or statuses). Defaults: an open
 * transaction of service A in office A, started by a random user so the one-open rule never gets in the way.
 */
export async function insertTransaction(ds, over = {}) {
  trackingCounter += 1;
  const row = {
    transaction_id: randomUUID(),
    tracking_no: `PUP-OSAS-20260101-${String(trackingCounter).padStart(4, '0')}-a${randomUUID().slice(0, 3)}`,
    service_id: SERVICE_A,
    service_code: 'PUP-OSAS-TOR-001',
    service_name: 'Transcript of Records',
    office_id: OFFICE_A,
    office_code: 'PUP-OSAS',
    service_classification: 'COMPLEX',
    standard_id: randomUUID(),
    standard_duration_days: 3,
    standard_duration_hours: 0,
    standard_duration_minutes: 0,
    counter_id: null,
    client_type: 'STUDENT',
    client_reference: null,
    client_email: null,
    started_at: new Date(Date.now() - 3600_000),
    started_by: randomUUID(),
    ended_at: null,
    ended_by: null,
    status: 'IN_PROGRESS',
    held_minutes: 0,
    hold_started_at: null,
    hold_reason: null,
    cancel_reason: null,
    elapsed_working_minutes: null,
    is_compliant: null,
    variance_minutes: null,
    is_backdated: false,
    receipt_email_status: 'NONE',
    receipt_email_attempts: 0,
    ...over,
  };
  const columns = Object.keys(row);
  await ds.query(
    `INSERT INTO transactions (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    columns.map((c) => row[c]),
  );
  return row;
}

export const staff = (id, officeId = OFFICE_A) => ({ id, role: ROLES.OFFICE_STAFF, officeId });
export const head = (id, officeId = OFFICE_A) => ({ id, role: ROLES.OFFICE_HEAD, officeId });
export const admin = (id = USERS.adminId) => ({ id, role: ROLES.SUPER_ADMIN, officeId: null });
