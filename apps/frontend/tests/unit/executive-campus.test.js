import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combineCampusRisk } from '../../src/lib/ui/campus-risk.js';
import { appNavForRole, landingForRole } from '../../src/lib/auth/permissions.js';
import { defaultSettingsHref } from '../../src/lib/ui/account-nav.js';
import { ROLES } from 'ccms-shared/roles';

test('Executive navigation keeps Dashboard and places Queue between Transactions and Reports', () => {
  const nav = appNavForRole(ROLES.EXECUTIVE).map((x) => x.href);
  assert.equal(landingForRole(ROLES.EXECUTIVE), '/');
  assert.equal(nav.includes('/campus'), false);
  assert.ok(nav.indexOf('/transactions') < nav.indexOf('/queue') && nav.indexOf('/queue') < nav.indexOf('/reports'));
  assert.equal(defaultSettingsHref(ROLES.EXECUTIVE), null);
});
test('campus risk preserves each office score and reports the oldest or stale data', () => {
  const a = { transaction_id: 'a', office_id: 'a', level: 'HIGH' }, b = { transaction_id: 'b', office_id: 'b', level: 'LOW' };
  const combined = combineCampusRisk([{ items: [a], as_of: '2026-12-04T10:00:00Z' }, { items: [b], as_of: '2026-12-04T09:00:00Z', stale: true }]);
  assert.deepEqual(combined.items, [a, b]);
  assert.equal(combined.as_of, '2026-12-04T09:00:00Z');
  assert.equal(combined.stale, true);
});
