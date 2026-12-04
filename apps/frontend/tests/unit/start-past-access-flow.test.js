import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ROLES } from 'ccms-shared/roles';
import { resolvePastAccessState } from '../../src/lib/ui/backdate.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('resolvePastAccessState (Start transaction past-entry access flow)', () => {
  const deniedMe = { what_i_can_do: [{ switch_key: 'STAFF_BACKDATE', switch_on: false }], extra_access: [] };
  const switchMe = { what_i_can_do: [{ switch_key: 'STAFF_BACKDATE', switch_on: true }], extra_access: [] };
  const grantMe = { what_i_can_do: [{ switch_key: 'STAFF_BACKDATE', switch_on: false }], extra_access: [{ permission_key: 'RECORD_PAST_TRANSACTIONS' }] };

  it('keeps both the past-transaction fields and the access warning hidden on initial render for every role', () => {
    for (const role of [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]) {
      for (const me of [null, {}, deniedMe, switchMe, grantMe]) {
        const state = resolvePastAccessState({ role, me, pastRequested: false });
        assert.equal(state.status, 'idle', `${role} should start idle`);
        assert.equal(state.showForm, false);
        assert.equal(state.showWarning, false);
        assert.equal(state.showLoading, false);
      }
    }
  });

  it('waits while permission is loading when Office Staff clicks the option before /me resolves, without flashing the warning or opening fields', () => {
    const staffLoading = resolvePastAccessState({ role: ROLES.OFFICE_STAFF, me: null, pastRequested: true });
    assert.deepEqual(staffLoading, {
      loading: true,
      pastAllowed: false,
      status: 'loading',
      showForm: false,
      showWarning: false,
      showLoading: true,
    });

    for (const role of [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD]) {
      const roleState = resolvePastAccessState({ role, me: null, pastRequested: true });
      assert.equal(roleState.loading, false);
      assert.equal(roleState.status, 'allowed');
      assert.equal(roleState.showForm, true);
      assert.equal(roleState.showWarning, false);
      assert.equal(roleState.showLoading, false);
    }
  });

  it('shows the warning and Request access only after Office Staff clicks the option and lacks both the switch and grant', () => {
    for (const me of [{}, deniedMe]) {
      const state = resolvePastAccessState({ role: ROLES.OFFICE_STAFF, me, pastRequested: true });
      assert.deepEqual(state, {
        loading: false,
        pastAllowed: false,
        status: 'denied',
        showForm: false,
        showWarning: true,
        showLoading: false,
      });
    }

    const executiveDenied = resolvePastAccessState({ role: ROLES.EXECUTIVE, me: {}, pastRequested: true });
    assert.equal(executiveDenied.status, 'denied');
    assert.equal(executiveDenied.showWarning, false);
  });

  it('opens the past-transaction form when Office Staff has STAFF_BACKDATE enabled or an active RECORD_PAST_TRANSACTIONS grant', () => {
    for (const me of [switchMe, grantMe]) {
      const state = resolvePastAccessState({ role: ROLES.OFFICE_STAFF, me, pastRequested: true });
      assert.deepEqual(state, {
        loading: false,
        pastAllowed: true,
        status: 'allowed',
        showForm: true,
        showWarning: false,
        showLoading: false,
      });
    }
  });
});

describe('StartTransactionForm & Transactions modal integration (source checks)', () => {
  const form = read('src/components/transactions/StartTransactionForm.js');
  const page = read('src/app/transactions/page.js');

  it('renders the Late entry option unconditionally (not gated on pastAllowed or non-empty services) and gates LockedNotice on pastAccess.showWarning', () => {
    assert.equal(form.includes('{pastAllowed ? <Section flat={embedded} title="Late entry"'), false);
    assert.ok(form.includes('<Section flat={embedded} title="Late entry" id="past-heading">'));
    assert.ok(form.includes('{pastAccess.showWarning ? ('));
    assert.ok(form.includes('permissionKey="RECORD_PAST_TRANSACTIONS"'));
    assert.ok(form.includes('{pastAccess.showLoading ? ('));
    assert.ok(form.includes('disabled={pastAccess.showLoading}'));
    assert.equal(/id="start-past"[\s\S]{0,160}services\.items\.length/.test(form), false);
  });

  it('resets pastRequested in togglePast(false) and startAnother(), and unmounts StartTransactionForm when the modal closes', () => {
    assert.ok(form.includes('resolvePastAccessState({ role: user.role, me, pastRequested })'));
    assert.match(form, /if \(!enabled\) \{[\s\S]*?pastRequestedRef\.current = false;[\s\S]*?setPastRequested\(false\);/);
    assert.match(form, /function startAnother\(\) \{[\s\S]*?setPastRequested\(false\);/);
    assert.ok(page.includes('{addOpen && !readOnly ? <StartTransactionForm key="add" user={user} embedded'));
  });
});
