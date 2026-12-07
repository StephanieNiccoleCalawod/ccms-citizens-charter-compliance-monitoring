import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { parseStartInput } from '../src/modules/transaction/start.js';
import { MSG } from '../src/modules/transaction/constants.js';

const now = new Date('2026-12-07T01:00:00Z');
const base = { service_id: '4f1c9a0e-6b2d-4c58-9a57-2f8f0c1d7e11', client_type: 'EXTERNAL', requirements_confirmed: true };
const details = (body, options = {}) => {
  try { parseStartInput({ ...base, ...body }, { now, ...options }); } catch (err) { return err.details; }
  return null;
};

describe('Client has no email (#12)', () => {
  it('is not asked for while the switch is off: a start with neither an email nor the tick is accepted, as before', () => {
    assert.equal(details({}), null);
    assert.equal(details({ client_email: '' }), null);
  });
  it('with the switch on, needs the email or the tick', () => {
    assert.equal(details({}, { requireEmail: true }).client_email, MSG.EMAIL_OR_NONE);
    assert.equal(details({ client_email: '  ' }, { requireEmail: true }).client_email, MSG.EMAIL_OR_NONE);
    assert.equal(details({ client_has_no_email: false }, { requireEmail: true }).client_email, MSG.EMAIL_OR_NONE);
    assert.equal(details({ client_email: 'ana@example.com' }, { requireEmail: true }), null);
    assert.equal(details({ client_has_no_email: true }, { requireEmail: true }), null);
  });
  it('the tick with no email keeps the email empty and returns the choice', () => {
    const input = parseStartInput({ ...base, client_has_no_email: true }, { now, requireEmail: true });
    assert.equal(input.clientEmail, null);
    assert.equal(input.clientHasNoEmail, true);
  });
  it('an email and the tick together are a contradiction, with the switch on or off', () => {
    for (const requireEmail of [true, false]) {
      assert.equal(details({ client_email: 'ana@example.com', client_has_no_email: true }, { requireEmail }).client_has_no_email, MSG.EMAIL_AND_NONE);
    }
  });
  it('the tick must be a real true or false, and a bad email is still reported as a bad email', () => {
    assert.equal(details({ client_has_no_email: 'yes' }).client_has_no_email, MSG.NO_EMAIL_FLAG);
    assert.equal(details({ client_email: 'nope' }, { requireEmail: true }).client_email, MSG.EMAIL);
  });
});
