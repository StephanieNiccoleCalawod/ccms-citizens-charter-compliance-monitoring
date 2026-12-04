import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { completeTransaction } from '../src/modules/transaction/complete.js';
import { deleteReceipt, uploadReceipt } from '../src/modules/receipts/receipts.js';
import { createMemoryStorage } from '../src/modules/receipts/storage.js';
import { createCoreClient } from '../src/modules/transaction/core-client.js';
import { POST as completeRoute } from '../src/app/api/transactions/[id]/complete/route.js';
import { USERS, SERVICE_A, admin, staff, call, ctx, req, tokens, insertTransaction, resetData, seedCoreServices, setupTestEnv } from './helpers.js';

let env; let storage; let core;
const now = () => new Date('2026-12-04T10:00:00+08:00');
const upload = { bytes: Buffer.from('89504e470d0a1a0a00000000', 'hex'), fileName: 'sample.png', declaredType: 'image/png', fields: { or_number: 'DEMO-001', amount: '150.00', receipt_date: '2026-12-03' } };
const mine = (over = {}) => insertTransaction(env.ds, { started_by: USERS.staffA, started_at: new Date('2026-12-03T10:00:00+08:00'), ...over });
const finish = (id) => completeTransaction(env.ds, { core, now }, staff(USERS.staffA), id, {});
before(async () => { env = await setupTestEnv(); seedCoreServices(env.core); core = createCoreClient(); });
after(async () => env?.teardown());
beforeEach(async () => { await resetData(env.ds); env.core.reset(); env.core.state.services.get(SERVICE_A).has_fee = true; storage = createMemoryStorage(); });

describe('mandatory proof of payment', () => {
  it('refuses absent/PENDING/DELETED receipts without any completion, rating, audit or analytics write', async () => {
    const t = await mine();
    for (const status of [null, 'PENDING', 'DELETED']) {
      await env.ds.query('DELETE FROM transaction_receipts');
      if (status) await env.ds.query(`INSERT INTO transaction_receipts
        (attachment_id,transaction_id,office_id,status,storage_key,content_type,size_bytes,sha256,or_number,amount,receipt_date,uploaded_by,deleted_at)
        VALUES ($1,$2,$3,$4,$5,'image/png',12,$6,'DEMO-001',150,'2026-12-03',$7,$8)`,
      [randomUUID(),t.transaction_id,t.office_id,status,randomUUID(),'0'.repeat(64),USERS.staffA,status === 'DELETED' ? now() : null]);
      await assert.rejects(finish(t.transaction_id), { code: 'RECEIPT_REQUIRED', status: 409 });
      const [row] = await env.ds.query('SELECT status,ended_at,version FROM transactions WHERE transaction_id=$1', [t.transaction_id]);
      assert.equal(row.status, 'IN_PROGRESS'); assert.equal(row.ended_at, null); assert.equal(row.version, 1);
    }
    for (const table of ['service_ratings','analytics_outbox','audit_outbox']) assert.equal((await env.ds.query(`SELECT count(*)::int n FROM ${table}`))[0].n, 0);
  });
  it('allows ACTIVE, locks deletion after completion for every role, and preserves bytes and audit count on refusal', async () => {
    const t = await mine();
    await uploadReceipt(env.ds, { storage, core, now }, staff(USERS.staffA), t.transaction_id, upload);
    assert.equal((await finish(t.transaction_id)).status, 'COMPLETED');
    const before = (await env.ds.query('SELECT count(*)::int n FROM audit_outbox'))[0].n;
    for (const user of [staff(USERS.staffA), { id: USERS.headA, role: 'office_head', officeId: t.office_id }, admin()]) {
      await assert.rejects(deleteReceipt(env.ds, { storage, core, now }, user, t.transaction_id), { code: 'RECEIPT_LOCKED', status: 409 });
    }
    assert.equal(storage.objects.size, 1);
    assert.equal((await env.ds.query('SELECT count(*)::int n FROM audit_outbox'))[0].n, before);
  });
  it('deletes while open; completing afterwards requires a fresh ACTIVE receipt', async () => {
    const t = await mine();
    await uploadReceipt(env.ds, { storage, core, now }, staff(USERS.staffA), t.transaction_id, upload);
    assert.equal((await deleteReceipt(env.ds, { storage, core, now }, staff(USERS.staffA), t.transaction_id)).deleted, true);
    await assert.rejects(finish(t.transaction_id), { code: 'RECEIPT_REQUIRED' });
  });
  it('allows no-fee and old Core, but refuses fee lookup failure/malformed fee before writing', async () => {
    for (const fee of [false, undefined]) {
      env.core.state.services.get(SERVICE_A).has_fee = fee;
      const t = await mine(); assert.equal((await finish(t.transaction_id)).status, 'COMPLETED');
    }
    for (const fee of ['yes', true]) {
      env.core.state.services.get(SERVICE_A).has_fee = fee;
      const t = await mine(); if (fee === true) env.core.setMode('down');
      await assert.rejects(finish(t.transaction_id), { code: 'SERVICE_FEE_UNAVAILABLE', status: 503 });
      assert.equal((await env.ds.query('SELECT status FROM transactions WHERE transaction_id=$1', [t.transaction_id]))[0].status, 'IN_PROGRESS');
      await env.ds.query('DELETE FROM transactions WHERE transaction_id=$1', [t.transaction_id]); env.core.reset();
    }
  });
  it('the HTTP completion route enforces the same rule and grandfathered history is not rechecked', async () => {
    const t = await mine();
    const result = await call(completeRoute, req('POST', `/transactions/${t.transaction_id}/complete`, { token: tokens.officeStaffA, body: {} }), ctx(t.transaction_id));
    assert.equal(result.status, 409); assert.equal(result.body.error.code, 'RECEIPT_REQUIRED');
    await env.ds.query("UPDATE transactions SET status='COMPLETED',ended_at=$2 WHERE transaction_id=$1", [t.transaction_id,now()]);
    env.core.setMode('down');
    await assert.rejects(finish(t.transaction_id), { code: 'INVALID_STATE' });
  });
  it('serializes completion and receipt deletion so a fee transaction cannot complete without its receipt', async () => {
    const t = await mine();
    await uploadReceipt(env.ds, { storage, core, now }, staff(USERS.staffA), t.transaction_id, upload);
    const results = await Promise.allSettled([finish(t.transaction_id), deleteReceipt(env.ds, { storage, core, now }, staff(USERS.staffA), t.transaction_id)]);
    const [row] = await env.ds.query('SELECT status FROM transactions WHERE transaction_id=$1', [t.transaction_id]);
    const active = await env.ds.query("SELECT attachment_id FROM transaction_receipts WHERE transaction_id=$1 AND status='ACTIVE'", [t.transaction_id]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(row.status === 'COMPLETED', active.length === 1);
  });
});
