// Email validation rules and modal behavior for Add / Edit Account (frontend pure checks and source checks).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ROLES } from 'ccms-shared/roles';
import {
  ACCOUNT_FIELD_ORDER,
  EMAIL_INVALID_MESSAGE,
  EMAIL_REQUIRED_MESSAGE,
  EMAIL_TAKEN_MESSAGE,
  accountEmailError,
  accountServerFieldErrors,
  firstInvalidAccountField,
  isValidAccountEmail,
  nextEmailErrorsOnBlur,
  nextEmailErrorsOnChange,
  normalizeAccountEmail,
  trimAccountEmail,
} from '../../src/lib/ui/account-email.js';
import { accountBody } from '../../src/lib/ui/account-position.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const accountsPage = read('src/app/accounts/page.js');

describe('account email validation rules', () => {
  it('trims outer spaces and preserves existing lowercase normalization rules', () => {
    assert.equal(trimAccountEmail('  Juan.DelaCruz@pup.edu.ph  '), 'Juan.DelaCruz@pup.edu.ph');
    assert.equal(trimAccountEmail(null), '');
    assert.equal(normalizeAccountEmail('  Juan.DelaCruz@PUP.EDU.PH  '), 'juan.delacruz@pup.edu.ph');
  });

  it('rejects empty and whitespace-only emails with "Enter an email address."', () => {
    for (const blank of ['', '   ', '\t  \n', null, undefined]) {
      assert.equal(accountEmailError(blank), EMAIL_REQUIRED_MESSAGE);
    }
    assert.equal(EMAIL_REQUIRED_MESSAGE, 'Enter an email address.');
  });

  it('rejects malformed emails with "Enter a valid email address."', () => {
    const malformed = [
      'nope',
      'ana@',
      '@pup.edu.ph',
      'ana@pup',
      'ana@.pup.edu.ph',
      'ana@pup..edu.ph',
      '.ana@pup.edu.ph',
      'ana.@pup.edu.ph',
      'ana..cruz@pup.edu.ph',
      'ana@-pup.edu.ph',
      'ana@pup-.edu.ph',
      'ana@pup.c',
      'ana cruz@pup.edu.ph',
      'ana@@pup.edu.ph',
      `${'a'.repeat(65)}@pup.edu.ph`,
      `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com`,
      123,
    ];
    for (const bad of malformed) {
      assert.equal(isValidAccountEmail(bad), false, `expected invalid: ${String(bad)}`);
      assert.equal(accountEmailError(bad), EMAIL_INVALID_MESSAGE, `expected message for: ${String(bad)}`);
    }
    assert.equal(EMAIL_INVALID_MESSAGE, 'Enter a valid email address.');
  });

  it('accepts valid trimmed/untrimmed PUP and external-domain emails', () => {
    for (const ok of [
      'ana.cruz@pup.edu.ph',
      '  Ana.Cruz+staff@PUP.EDU.PH  ',
      'staff.user@gmail.com',
      'registrar_01@sub.domain.org',
    ]) {
      assert.equal(isValidAccountEmail(ok), true, ok);
      assert.equal(accountEmailError(ok), null, ok);
    }
  });
});

describe('account email blur, change, server error mapping, and focus helpers', () => {
  it('validates on blur only after interaction and clears or updates on change', () => {
    assert.deepEqual(nextEmailErrorsOnBlur({}, '', false), {}, 'blur without interaction does not show an error');
    assert.deepEqual(nextEmailErrorsOnBlur({}, '   ', true), { email: EMAIL_REQUIRED_MESSAGE });
    assert.deepEqual(nextEmailErrorsOnBlur({}, 'bad-email', true), { email: EMAIL_INVALID_MESSAGE });
    assert.deepEqual(nextEmailErrorsOnBlur({ email: EMAIL_INVALID_MESSAGE, full_name: 'Required' }, '  ok@pup.edu.ph  ', true), { full_name: 'Required' });
    assert.deepEqual(nextEmailErrorsOnBlur({ email: EMAIL_TAKEN_MESSAGE }, 'dupe@pup.edu.ph', true), { email: EMAIL_TAKEN_MESSAGE }, 'blur when the result modal opens preserves the duplicate error');

    // Stale duplicate error clears as soon as user edits email; invalid format clears once valid
    assert.deepEqual(nextEmailErrorsOnChange({ email: EMAIL_TAKEN_MESSAGE }, 'dupe2@'), {});
    assert.deepEqual(nextEmailErrorsOnChange({ email: EMAIL_INVALID_MESSAGE }, 'still-bad'), { email: EMAIL_INVALID_MESSAGE });
    assert.deepEqual(nextEmailErrorsOnChange({ email: EMAIL_INVALID_MESSAGE }, '  now.valid@gmail.com '), {});
  });

  it('maps server EMAIL_TAKEN / 409 conflicts onto the email field using the required message', () => {
    assert.equal(EMAIL_TAKEN_MESSAGE, 'An account already uses this email address.');
    assert.deepEqual(
      accountServerFieldErrors({ status: 409, code: 'EMAIL_TAKEN', details: { email: 'Email already in use' } }),
      { email: 'An account already uses this email address.' },
    );
    assert.deepEqual(
      accountServerFieldErrors({ status: 409, code: 'EMAIL_TAKEN', details: null }),
      { email: 'An account already uses this email address.' },
    );
    assert.deepEqual(
      accountServerFieldErrors({ status: 400, code: 'VALIDATION_ERROR', details: { full_name: 'Full name is required', email: 'Enter a valid email address.' } }),
      { full_name: 'Full name is required', email: 'Enter a valid email address.' },
    );
  });

  it('focuses the first invalid field in modal order and trims email in accountBody without mutating form state', () => {
    assert.deepEqual(ACCOUNT_FIELD_ORDER, ['employee_no', 'full_name', 'email', 'position', 'role', 'office_id', 'password']);
    assert.equal(firstInvalidAccountField({ password: 'Too short', email: EMAIL_INVALID_MESSAGE }), 'email');
    assert.equal(firstInvalidAccountField({ email: EMAIL_REQUIRED_MESSAGE, full_name: 'Full name is required' }), 'full_name');
    assert.equal(firstInvalidAccountField({}), null);

    const form = { employee_no: 'EMP-1', full_name: 'Ana Cruz', email: '  ana.cruz@pup.edu.ph  ', role: ROLES.OFFICE_STAFF, office_id: 'o-1', position: ' Clerk ' };
    const body = accountBody(form, { officeBound: true });
    assert.equal(body.email, 'ana.cruz@pup.edu.ph');
    assert.equal(form.email, '  ana.cruz@pup.edu.ph  ', 'form state retains entered text on validation/server error');
  });
});

describe('Add / Edit Account modal email validation wiring (source checks)', () => {
  it('validates on blur after interaction, shows FieldError directly below Email, and focuses first invalid field on Save while keeping the modal open', () => {
    assert.match(accountsPage, /emailInteractedRef\.current = true;/);
    assert.match(accountsPage, /onFocus=\{\(\) => \{ emailInteractedRef\.current = true; \}\}/);
    assert.match(accountsPage, /onBlur=\{\(e\) => setFieldErrors\(\(current\) => nextEmailErrorsOnBlur\(current, e\.target\.value, emailInteractedRef\.current\)\)\}/);
    assert.match(accountsPage, /aria-invalid=\{fieldErrors\.email \? 'true' : undefined\}/);
    assert.match(accountsPage, /aria-describedby=\{fieldErrors\.email \? 'email-error' : undefined\}/);
    assert.match(accountsPage, /<FieldError id="email-error">\{fieldErrors\.email\}<\/FieldError>/);
    assert.match(accountsPage, /focusFirstInvalid\(clientErrors\)/);
    assert.match(accountsPage, /focusFirstInvalid\(serverErrors\)/);
    // setForm(null) only appears inside the try block after apiFetch resolves, never in validation return or catch
    // The same for Save and for Add Account's "Send invitation" (which also saves the account).
    for (const [start, end] of [['async function save(', 'async function findInClerk('], ['async function sendInvitation(', 'async function runConfirmed(']]) {
      const saveFn = accountsPage.slice(accountsPage.indexOf(start), accountsPage.indexOf(end));
      const tryAt = saveFn.indexOf('try {');
      const catchAt = saveFn.indexOf('} catch (err) {');
      assert.ok(saveFn.slice(0, tryAt).indexOf('setForm(null)') === -1, `${start}: client validation leaves modal open`);
      assert.ok(saveFn.slice(tryAt, catchAt).includes('setForm(null)'), `${start}: success closes modal`);
      assert.ok(saveFn.slice(catchAt).indexOf('setForm(null)') === -1, `${start}: server error leaves modal open`);
    }
  });
});
