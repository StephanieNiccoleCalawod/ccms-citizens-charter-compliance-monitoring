import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXCEPTION, makeSanitizer, planCleanup } from './s8-59-name-cleanup.mjs';
import { cleanupStatements } from './s8-59-cleanup-sql.mjs';
const identity = [{ account_id: 'a', full_name: 'Approved Mock' }, { account_id: EXCEPTION, full_name: 'Approved Exception' }];
const base = { identity, transactions: [{ transaction_id: 't', started_by: 'a', started_by_name: 'Former Example', row_hash: 'hash' }], registry: [{ student_number: 's', full_name: 'Citizen Example' }], complaints: [], audits: [], outbox: [], reports: [] };
test('linked copies use Identity; exception and blank fields remain unchanged', () => {
  const data = { ...base, transactions: [...base.transactions, { transaction_id: 'e', started_by: EXCEPTION, started_by_name: 'Retained Example' }] };
  const result = planCleanup(data);
  assert.equal(result.plan.find(x => x.id === 't').patch.started_by_name, 'Approved Mock');
  assert.equal(result.plan.some(x => x.id === 'e'), false);
});
test('unmatched contexts receive the specified placeholders; emails and Charter names survive', () => {
  const s = makeSanitizer(base);
  const input = { full_name: 'Unknown Example', complainant_name: 'Unknown Citizen', third_party_name: 'Unknown Third Party', email: 'Former Example@example.test', office_name: 'Former Example', service_name: 'Citizen Example', status: 'IN_PROGRESS', description: 'Former Example helped Citizen Example. See https://example.test/Former Example@example.test' };
  const out = s.json(input);
  assert.equal(out.full_name, 'Staff member'); assert.equal(out.complainant_name, 'Citizen'); assert.equal(out.third_party_name, 'Third party');
  for (const key of ['email', 'office_name', 'service_name', 'status']) assert.equal(out[key], input[key]);
  assert.match(out.description, /^Approved Mock helped Citizen Example\./);
});
test('account audit before/after copies use the linked name and preserve other values', () => {
  const s = makeSanitizer(base), value = { account_id: 'a', full_name: 'Former Example', email: 'a@example.test', is_active: true };
  assert.deepEqual(s.json(value), { ...value, full_name: 'Approved Mock' });
  assert.equal(s.json({ account_id: EXCEPTION, full_name: 'Retained Example' }).full_name, 'Retained Example');
});
test('a confirmed account also repairs an empty outage fallback', () => {
  const result = planCleanup({ ...base, transactions: [{ transaction_id: 'blank', started_by: 'a', started_by_name: null }] });
  assert.equal(result.plan.find(x => x.id === 'blank').patch.started_by_name, 'Approved Mock');
});
test('repeated planning is idempotent and does not mutate input', () => {
  const data = structuredClone(base), before = structuredClone(data), first = planCleanup(data);
  assert.deepEqual(data, before);
  for (const p of first.plan) Object.assign(data[p.table === 'transactions' ? 'transactions' : 'registry'].find(r => r[p.key] === p.id), p.patch);
  assert.equal(planCleanup(data).plan.length, 0);
});

test('registry identities survive cleanup, including approved mock names and placeholders', () => {
  const registry = ['John Mock', 'Maria Mock', 'Citizen', ''].map((full_name, i) => ({ student_number: String(i), full_name }));
  const data = { ...base, registry };
  const before = structuredClone(data);
  assert.equal(planCleanup(data).plan.some(p => p.table === 'registry_people'), false);
  assert.equal(makeSanitizer(data).text('John Mock helped Maria Mock.'), 'John Mock helped Maria Mock.');
  assert.deepEqual(data, before);
});

test('SQL generation rejects a registry patch from an old cleanup plan', () => {
  assert.throws(() => cleanupStatements([{ table: 'registry_people', key: 'student_number', id: 's', row_hash: 'a'.repeat(32), patch: { full_name: 'Citizen' } }]), /Unexpected cleanup/);
});
