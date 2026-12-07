import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { parseStartInput } from '../src/modules/transaction/start.js';
import { MSG } from '../src/modules/transaction/constants.js';

const now = new Date('2026-12-07T01:00:00Z');
const base = { service_id: '4f1c9a0e-6b2d-4c58-9a57-2f8f0c1d7e11', client_type: 'EXTERNAL', requirements_confirmed: true };
const details = (body) => {
  try { parseStartInput({ ...base, ...body }, { now }); } catch (err) { return err.details; }
  return null;
};

describe('DEF-12 explicit transaction email choice', () => {
  it('requires a boolean choice even with a valid address; an old environment switch cannot bypass it', () => {
    for (const client_has_no_email of [undefined, null, '', 'true', 'false', 0, 1]) {
      assert.equal(details({ client_has_no_email, client_email: 'ana@example.com' }).client_has_no_email, MSG.NO_EMAIL_FLAG);
    }
  });
  it('has email requires a valid address', () => {
    for (const client_email of [undefined, null, '', '  ']) assert.equal(details({ client_has_no_email: false, client_email }).client_email, MSG.EMAIL_OR_NONE);
    for (const client_email of ['bad', 'a@b', 'a b@c.d', 42, 'x'.repeat(250) + '@a.bc']) assert.equal(details({ client_has_no_email: false, client_email }).client_email, MSG.EMAIL);
    assert.equal(details({ client_has_no_email: false, client_email: ' ana@example.com ' }), null);
  });
  it('no email succeeds and rejects a contradictory address', () => {
    const input = parseStartInput({ ...base, client_has_no_email: true }, { now });
    assert.equal(input.clientEmail, null);
    assert.equal(input.clientHasNoEmail, true);
    assert.equal(details({ client_has_no_email: true, client_email: 'ana@example.com' }).client_has_no_email, MSG.EMAIL_AND_NONE);
  });
  it('still validates every required transaction field', () => {
    for (const field of ['service_id', 'client_type', 'requirements_confirmed']) {
      assert.ok(details({ client_has_no_email: true, [field]: undefined })[field], field);
    }
  });
});
