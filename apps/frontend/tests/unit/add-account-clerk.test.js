// Add Account modal: "Find in Clerk" and "Send invitation" for the email in the form.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ADD_ACCOUNT_CLERK_CODES, NO_CLERK_ACCOUNT, addAccountClerkStatus, clerkMatchForForm, clerkToolsNote, invitationOutcome, prefillFullName } from '../../src/lib/ui/clerk-access.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const match = { clerk_user_id: 'user_1', email: 'maria@pup.edu.ph', name: 'Maria Santos', banned: false, locked: false, already_linked: false };
const status = (extra = {}) => ({ email: 'maria@pup.edu.ph', matches: [], invitation: null, account: null, ...extra });

describe('Find in Clerk: the status of the email', () => {
  it('a matching Clerk user is shown, and its name fills an empty Full name only', () => {
    const found = status({ matches: [match] });
    assert.deepEqual(addAccountClerkStatus(found), { found: true, lines: ['Clerk account found: Maria Santos (maria@pup.edu.ph).'] });
    assert.equal(prefillFullName('', found), 'Maria Santos');
    assert.equal(prefillFullName('   ', found), 'Maria Santos');
    assert.equal(prefillFullName('Ma. Clara Santos', found), 'Ma. Clara Santos', 'what was typed is kept');
    assert.equal(prefillFullName('', status({ matches: [{ ...match, name: null }] })), '');
  });

  it('no Clerk user: the plain sentence', () => {
    assert.deepEqual(addAccountClerkStatus(status()), { found: false, lines: [NO_CLERK_ACCOUNT] });
    assert.equal(NO_CLERK_ACCOUNT, 'No Clerk account found for this email.');
  });

  it('a pending invitation and an existing CCCMS account are said in plain language, with the date', () => {
    const fmt = (iso) => `on ${iso.slice(0, 10)}`;
    assert.deepEqual(addAccountClerkStatus(status({ invitation: { source: 'clerk', invited_at: '2026-12-03T06:30:00.000Z' } }), { formatDate: fmt }).lines,
      [NO_CLERK_ACCOUNT, 'An invitation for this email is already waiting in Clerk (sent on 2026-12-03).']);
    assert.deepEqual(addAccountClerkStatus(status({ invitation: { source: 'cccms', invited_at: null }, account: { full_name: 'Juan Dela Cruz' } })).lines,
      [NO_CLERK_ACCOUNT, 'A CCCMS invitation for this email is waiting to be accepted.', 'A CCCMS account already uses this email (Juan Dela Cruz).']);
  });

  it('a Clerk user linked elsewhere, banned or locked is not offered as a match', () => {
    const linked = status({ matches: [{ ...match, already_linked: true }] });
    assert.equal(clerkMatchForForm(linked), null);
    assert.equal(prefillFullName('', linked), '');
    assert.deepEqual(addAccountClerkStatus(linked), { found: true, lines: ['A Clerk account uses this email, but it is already linked to another CCCMS account.'] });
    assert.match(addAccountClerkStatus(status({ matches: [{ ...match, locked: true }] })).lines[1], /banned or locked/);
  });
});

describe('Send invitation: the outcome', () => {
  it('sent, or saved without the invitation (with the reason)', () => {
    assert.deepEqual(invitationOutcome({ account: { email: 'new@pup.edu.ph' }, invitation: { sent: true, invited_at: 'x' } }),
      { ok: true, message: 'Account created. A Clerk invitation was sent to new@pup.edu.ph.' });
    assert.deepEqual(invitationOutcome({ account: { email: 'new@pup.edu.ph' }, invitation: { sent: false, message: 'Clerk could not send the invitation right now.' } }),
      { ok: false, message: 'Account created, but the invitation was not sent. Clerk could not send the invitation right now. You can send it from Clerk Sign-in Access.' });
    assert.deepEqual(ADD_ACCOUNT_CLERK_CODES, ['CLERK_USER_EXISTS', 'CLERK_INVITATION_PENDING']);
  });
});

describe('Add Account: when the Clerk actions are switched off', () => {
  it('says which action is off and that Save still works', () => {
    assert.equal(clerkToolsNote({ directory: true, invitations: true }), '');
    assert.match(clerkToolsNote({}), /^Find in Clerk and Send invitation are not turned on yet..*Save still works.$/);
    assert.match(clerkToolsNote({ directory: true }), /^Send invitation is not turned on yet/);
    assert.match(clerkToolsNote({ invitations: true }), /^Find in Clerk is not turned on yet/);
    assert.match(clerkToolsNote({ failed: true }), /could not be loaded/);
  });
});

describe('Add Account modal wiring', () => {
  const page = read('src/app/accounts/page.js');
  const api = read('src/lib/api/clerk-access.js');

  it('uses the Identity lookup and invitation endpoints (server-side Clerk, Super Admin only there)', () => {
    assert.match(api, /findClerkLoginByEmail = \(email\) => apiFetch\(`\$\{ACCOUNTS_API\}\/clerk-lookup`, \{ method: 'POST', body: \{ email \} \}\)/);
    assert.match(api, /createAccountWithClerkInvitation = \(body\) => apiFetch\(`\$\{ACCOUNTS_API\}\/clerk-invitation`, \{ method: 'POST', body \}\)/);
    assert.match(page, /listClerkLinks\(\)\s*\n\s*\.then\(\(links\) => setClerkTools\(\{ loaded: true, failed: false, directory: links\?\.directory === true, invitations: links\?\.invitations === true \}\)\)/);
  });

  it('footer: Cancel on the left; Find in Clerk, Send invitation and Save on the right, in that order (Add Account only)', () => {
    // Shown whenever Clerk sign-in is on; a switched-off action is disabled with the reason instead of hidden.
    assert.match(page, /const showClerkActions = Boolean\(form && !form\.id && clerkEnabled\(\)\);/);
    const footer = page.slice(page.indexOf('footer={'), page.indexOf('<form id="account-form"'));
    assert.match(footer, /<button type="button" className="btn-secondary mr-auto" onClick=\{formGuard\.requestClose\} disabled=\{busy\}>Cancel<\/button>/);
    assert.match(footer, /<div className="flex min-w-0 max-w-full flex-wrap justify-end gap-2" data-testid="account-footer-actions">/, 'wraps in order, never clipped');
    const order = ['>Cancel<', '<AddAccountClerkButtons', '<SubmitButton form="account-form"'].map((t) => footer.indexOf(t));
    assert.ok(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1])), `order ${order}`);
    const buttons = page.slice(page.indexOf('function AddAccountClerkButtons'), page.indexOf('function AddAccountClerkNotes'));
    assert.ok(buttons.indexOf('Find in Clerk') < buttons.indexOf('Send invitation'));
    assert.match(buttons, /disabled=\{busy \|\| !tools\.directory\}[^\n]*onClick=\{onFind\}/);
    assert.match(buttons, /\|\| blocked \|\| !tools\.invitations\}[^\n]*onClick=\{onInvite\}/);
    assert.match(footer, /onFind=\{findInClerk\}\s*onInvite=\{sendInvitation\}/, 'the existing handlers');
    // The availability note sits with the buttons (above them in the footer); the email's own messages stay under Email.
    assert.match(footer, /\{showClerkActions \? <AddAccountClerkNotes tools=\{clerkTools\} \/> : null\}/);
    assert.match(page, /<p className="text-amber-800" data-testid="account-clerk-off">\{off\}<\/p>/);
    const form = page.slice(page.indexOf('<form id="account-form"'), page.indexOf('</form>'));
    assert.match(form, /<FieldError id="email-error">\{fieldErrors\.email\}<\/FieldError>\s*\{showClerkActions \? <AddAccountClerkStatus check=\{clerkCheck\} \/> : null\}/);
    assert.doesNotMatch(form, /AddAccountClerkButtons|Find in Clerk/, 'no Clerk buttons left under Email');
  });

  it('the modal keeps the footer fixed while the body scrolls, and the footer row wraps', () => {
    const modal = read('src/components/modals/Modal.js');
    assert.match(modal, /<div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line px-4 py-4 sm:px-6">\{footer\}<\/div>/);
  });

  it('Find in Clerk validates the email first and never saves; Send invitation runs the Save checks and one request at a time', () => {
    const find = page.slice(page.indexOf('async function findInClerk'), page.indexOf('async function sendInvitation'));
    assert.match(find, /const problem = accountEmailError\(form\.email\);\s*if \(problem\)/);
    assert.doesNotMatch(find, /ACCOUNTS_API|createAccount/);
    const invite = page.slice(page.indexOf('async function sendInvitation'), page.indexOf('// The Clerk Sign-in Access tab'));
    assert.match(invite, /if \(busy\) return;[^\n]*\n\s*if \(formProblems\('Unable to send invitation'\)\) return;/);
    assert.match(invite, /setBusy\(true\);\s*setInviting\(true\);/);
    assert.match(invite, /ADD_ACCOUNT_CLERK_CODES\.includes\(err\?\.code\)[\s\S]*setClerkCheck\(\{ loading: false, email, status: err\.details\?\.status \?\? null/);
    assert.match(invite, /showFailure\(err, \{ title: 'Unable to send invitation'/, 'other failures keep the form as typed, like Save');
    assert.match(page, /loading=\{inviting\} loadingLabel="Sending…"/);
    assert.match(page, /loading=\{check\?\.loading === true\} loadingLabel="Finding…"/);
  });

  it('a result is dropped when the email changes; the status is announced', () => {
    assert.match(page, /current\.email\.trim\(\)\.toLowerCase\(\) !== email\.trim\(\)\.toLowerCase\(\) \? null : current/);
    assert.match(page, /role="status" aria-live="polite" data-testid="account-clerk-status"/);
  });
});
