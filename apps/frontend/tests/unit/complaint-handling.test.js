// CC034 / CC035 staff complaints page: rules, calls and source checks (not a browser).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ROLES } from 'ccms-shared/roles';
import { acknowledgeComplaint, getComplaintForStaff, listComplaintsForStaff, resolveComplaint } from '../../src/lib/api/complaint-handling.js';
import { appNavForRole } from '../../src/lib/auth/permissions.js';
import { TEXT_LIMITS } from 'ccms-shared/text-limits';
import { COULD_NOT_EMAIL, REPLY_MAX, canHandleComplaints, complaintActions, contactValue, deliveryView, dueText, failureMessage, replyError, seesContact, statusText } from '../../src/lib/ui/complaint-handling.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('calls', () => {
  it('use the right addresses, methods and bodies', async () => {
    const calls = [];
    const f = async (path, options) => { calls.push([path, options]); return {}; };
    await listComplaintsForStaff({ officeId: 'o', status: 'RECEIVED', overdue: true, page: 2, pageSize: 20 }, f);
    await listComplaintsForStaff({}, f);
    await getComplaintForStaff('a b', f);
    await acknowledgeComplaint('x', f);
    await resolveComplaint('x', 'Done', f);
    assert.equal(calls[0][0], '/api/logs/complaints?office_id=o&status=RECEIVED&overdue=true&page=2&page_size=20');
    assert.equal(calls[1][0], '/api/logs/complaints');
    assert.equal(calls[2][0], '/api/logs/complaints/a%20b');
    assert.deepEqual(calls[3], ['/api/logs/complaints/x/acknowledge', { method: 'POST', body: {} }]);
    assert.deepEqual(calls[4], ['/api/logs/complaints/x/resolve', { method: 'POST', body: { reply: 'Done' } }]);
  });
});

describe('rules', () => {
  it('only Super Admin and Office Head handle complaints and see the contact', () => {
    for (const role of [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD]) { assert.equal(canHandleComplaints(role), true); assert.equal(seesContact(role), true); }
    for (const role of [ROLES.EXECUTIVE, ROLES.OFFICE_STAFF]) { assert.equal(canHandleComplaints(role), false); assert.equal(seesContact(role), false); }
  });
  it('offers the next step only, forward only', () => {
    assert.deepEqual(complaintActions({ status: 'RECEIVED' }, ROLES.OFFICE_HEAD), { acknowledge: true, resolve: false });
    assert.deepEqual(complaintActions({ status: 'ACKNOWLEDGED' }, ROLES.OFFICE_HEAD), { acknowledge: false, resolve: true });
    assert.deepEqual(complaintActions({ status: 'RESOLVED' }, ROLES.SUPER_ADMIN), { acknowledge: false, resolve: false });
    assert.deepEqual(complaintActions({ status: 'RECEIVED' }, ROLES.EXECUTIVE), { acknowledge: false, resolve: false });
    assert.deepEqual(complaintActions({ status: 'ACKNOWLEDGED' }, ROLES.OFFICE_STAFF), { acknowledge: false, resolve: false });
  });
  it('needs a reply of 1 to 2000 characters', () => {
    assert.ok(replyError('')); assert.ok(replyError('   ')); assert.ok(replyError('x'.repeat(2001)));
    assert.equal(replyError(' ok '), ''); assert.equal(replyError('x'.repeat(2000)), '');
  });
  it('words status, due date and failures', () => {
    assert.equal(statusText({ status: 'ACKNOWLEDGED', overdue: true }), 'Acknowledged, overdue');
    assert.equal(statusText({ status: 'RESOLVED', overdue: false }), 'Resolved');
    assert.equal(dueText({ due_at: null }), 'Not available yet');
    assert.match(failureMessage({ status: 403 }), /permission/);
    assert.match(failureMessage({ status: 409, code: 'COMPLAINT_INVALID_STATE', message: 'Acknowledge the complaint before resolving it.' }), /Acknowledge/);
  });
});

describe('menu and page', () => {
  const labels = (role, access) => appNavForRole(role, access).map((i) => i.label);
  it('Complaints is in the menu for Super Admin, Office Head and Executive; for Office Staff only while switch 3 is on', () => {
    for (const role of [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.EXECUTIVE]) assert.ok(labels(role).includes('Complaints'), role);
    assert.ok(!labels(ROLES.OFFICE_STAFF).includes('Complaints'));
    assert.ok(!labels(ROLES.OFFICE_STAFF, { complaints: false }).includes('Complaints'));
    assert.ok(labels(ROLES.OFFICE_STAFF, { complaints: true }).includes('Complaints'));
  });
  it('the page is guarded by role, uses the shared table, and keeps the citizen contact behind the role check', () => {
    const page = read('src/app/complaints/page.js');
    assert.match(page, /allowedRoles=\{\[ROLES\.SUPER_ADMIN, ROLES\.OFFICE_HEAD, ROLES\.EXECUTIVE, ROLES\.OFFICE_STAFF\]\}/);
    const view = read('src/components/complaints/ComplaintsPage.js');
    assert.match(view, /DataTable/);
    assert.match(view, /contactValue\(complaint, 'complainant_name'\)/);
    assert.match(view, /contactValue\(complaint, 'complainant_email'\)/);
    assert.doesNotMatch(view, /<table/);
  });
});

describe('DEF-11: contact details by role, as the server sends them', () => {
  it('Super Admin full, Office Head masked as sent, Executive and Office Staff Hidden (field absent)', () => {
    const full = { complainant_name: 'Juan Dela Cruz', complainant_email: 'juan@gmail.com' };
    assert.equal(contactValue(full, 'complainant_name'), 'Juan Dela Cruz');
    assert.equal(contactValue(full, 'complainant_email'), 'juan@gmail.com');
    const masked = { complainant_name: 'J*** D***', complainant_email: 'j***@g***.com' };
    assert.equal(contactValue(masked, 'complainant_name'), 'J*** D***');
    assert.equal(contactValue(masked, 'complainant_email'), 'j***@g***.com', 'never unmasked or rebuilt');
    assert.equal(contactValue({ reference: 'CMP-1' }, 'complainant_name'), 'Hidden');
    assert.equal(contactValue({ reference: 'CMP-1' }, 'complainant_email'), 'Hidden');
    assert.equal(contactValue(null, 'complainant_email'), 'Hidden');
  });
  it('"Not given" only when the field is present and empty', () => {
    assert.equal(contactValue({ complainant_name: null }, 'complainant_name'), 'Not given');
    assert.equal(contactValue({ complainant_email: '' }, 'complainant_email'), 'Not given');
    assert.equal(contactValue({ complainant_email: '  ' }, 'complainant_email'), 'Not given');
  });
});

describe('DEF-10 E: email delivery on the complaint (Super Admin and Office Head)', () => {
  it('no delivery block for roles the server sends none to', () => {
    assert.equal(deliveryView(undefined), null);
    assert.equal(deliveryView(null), null);
  });
  it('shows each email, and the could-not-email line when one failed', () => {
    const view = deliveryView({ received: 'SENT', acknowledged: 'FAILED', resolved: null, could_not_email: true, no_address: false });
    assert.deepEqual(view.rows.map((r) => [r.key, r.text]), [['received', 'Sent'], ['acknowledged', 'Could not send'], ['resolved', 'Not sent yet']]);
    assert.equal(view.couldNotEmail, true);
    assert.equal(COULD_NOT_EMAIL, 'The citizen could not be emailed.');
    assert.equal(deliveryView({ received: 'NO_ADDRESS', acknowledged: null, resolved: null, could_not_email: false, no_address: true }).noAddress, true);
    assert.equal(deliveryView({ received: 'PENDING' }).rows[0].text, 'Waiting to send');
  });
  it('DEF-14: the reply limit is the shared server limit and the reply box has a counter', () => {
    assert.equal(REPLY_MAX, TEXT_LIMITS.complaintReply);
    const view = read('src/components/complaints/ComplaintsPage.js');
    assert.match(view, /<CharCounter id="complaint-reply-count" value=\{reply\} max=\{REPLY_MAX\} \/>/);
  });
});
