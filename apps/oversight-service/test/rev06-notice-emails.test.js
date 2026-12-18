// REV-06 Phase 1 (Oversight): the emails for COMPLAINT_RESOLVED and ACCESS_DECISION. Real database as the runtime role; Identity and the mail provider are stand-ins.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { NOTICE_TYPE_LIST, ROLES, TransportError, createDataSource, setDataSource } from 'ccms-shared';
import { POST as auditRoute } from '../src/app/api/audit-events/route.js';
import { GET as noticeJobRoute } from '../src/app/api/jobs/notice-emails/route.js';
import { entities } from '../src/lib/entities/index.js';
import { setDeadlineProvider } from '../src/modules/complaints/handling.js';
import { POST as resolveRoute } from '../src/app/api/complaints/[id]/resolve/route.js';
import { ACCESS_ACTIONS, RecipientLookupError, attemptNotice, composeNotice, createRecipientLookup, idempotencyKeyFor, noticeAccessDecision, noticeComplaintResolved, runNoticeEmailJob, setNoticeTransport, setRecipientLookup } from '../src/modules/notifications/notice-emails.js';
import { ACCESS_TEXT } from '../src/modules/notifications/notifications.js';
import { OFFICE_A, OFFICE_B, SERVICE_KEY, USERS, call, event, fakeGate, req, roleUrl, setupTestEnv, switchState, tokens } from './helpers.js';

const BASE = 'https://ccms.example.test';
const ALL_ON = Object.fromEntries(NOTICE_TYPE_LIST.map((t) => [t, true]));
const CITIZEN = { name: 'Juana Citizen', email: 'juana.citizen@example.com', description: 'A private description of the problem.' };

let env;
let writer;
let directory; // account_id -> what Identity answers
let lookupCalls;
let identityDown;
let transport;

const person = (role, officeId, over = {}) => {
  const id = randomUUID();
  directory.set(id, { account_id: id, role, office_id: officeId, email: `${role}.${id.slice(0, 6)}@pup.example.edu`, email_enabled: { ...ALL_ON }, ...over });
  return directory.get(id);
};

const fakeLookup = async (query) => {
  lookupCalls.push(query);
  if (identityDown) throw new RecipientLookupError('down');
  const all = [...directory.values()];
  if (query.accountId) return all.filter((p) => p.account_id === query.accountId);
  const inOffice = all.filter((p) => (p.role === ROLES.OFFICE_HEAD || p.role === ROLES.OFFICE_STAFF) && p.office_id === query.officeId);
  return query.includeSuperAdmin ? [...inOffice, ...all.filter((p) => p.role === ROLES.SUPER_ADMIN)] : inOffice;
};

function fakeTransport(plan = [], { idempotent = true } = {}) {
  const calls = [];
  return {
    configured: true,
    idempotent,
    calls,
    async send(message) {
      calls.push(message);
      const outcome = plan.length ? plan.shift() : 'ok';
      if (outcome === 'retry') throw new TransportError('TIMEOUT', 'slow', { retryable: true });
      if (outcome === 'refuse') throw new TransportError('HTTP_422', 'refused', { retryable: false });
      return { providerMessageId: `msg-${calls.length}` };
    },
  };
}

async function resolvedComplaint(officeId = OFFICE_A, { seeded = false, resolvedAt = new Date() } = {}) {
  const id = randomUUID();
  const reference = `CMP-20261218-${id.slice(0, 4).toUpperCase().replace(/[01OIL]/g, 'A')}-ABCD-EFGH-JKMN`;
  await env.ds.query(
    `INSERT INTO complaints (complaint_id, reference, office_id, category, description, complainant_name, complainant_email, status, created_at, acknowledged_at, acknowledged_by, resolved_at, resolved_by, reply, due_at)
     VALUES ($1,$2,$3,'DELAYED_SERVICE',$4,$5,$6,'RESOLVED',$7,$7,$8,$9,$8,'We fixed it.',$9)`,
    [id, reference, officeId, CITIZEN.description, CITIZEN.name, CITIZEN.email, new Date(resolvedAt.getTime() - 3_600_000), USERS.headA, resolvedAt],
  );
  if (!seeded) {
    // A real resolution writes its audit entry (resolveComplaint); a seeded demo complaint is inserted directly and has none.
    await env.ds.query(
      `INSERT INTO audit_log (audit_id, actor_user_id, actor_role, action, entity_type, entity_id, entity_name, office_id, before_value, after_value, occurred_at)
       VALUES ($1, $2, 'office_head', 'COMPLAINT_RESOLVED', 'complaint', $3, $4, $5, '{}'::jsonb, '{}'::jsonb, $6)`,
      [randomUUID(), USERS.headA, id, reference, officeId, resolvedAt],
    );
  }
  return { complaint_id: id, reference, office_id: officeId };
}

const rows = async () => env.ds.query('SELECT * FROM notice_emails ORDER BY created_at, notice_email_id');
const opts = (extra = {}) => ({ env: { PUBLIC_BASE_URL: BASE, ...extra.env }, gate: fakeGate, transport, ...extra });
const answer = (action, accountId, over = {}) => ({
  audit_id: randomUUID(), action, entity_type: 'access_request',
  after_value: { account_id: accountId, permission_key: 'REPORTS_PER_PERSON', ends_on: '2026-12-31', ...over },
});
const waitFor = async (check, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const value = await check(); if (value) return value; await new Promise((r) => setTimeout(r, 25)); }
  return null;
};

before(async () => {
  env = await setupTestEnv();
  writer = createDataSource({ url: roleUrl(env.url, 'ccms_logs_writer'), entities, synchronize: false });
  await writer.initialize();
});
after(async () => { setRecipientLookup(null); setNoticeTransport(null); setDeadlineProvider(null); await writer?.destroy(); await env?.teardown(); });
beforeEach(async () => {
  await env.ds.query('DELETE FROM notice_emails');
  await env.ds.query("DELETE FROM audit_log WHERE entity_type IN ('complaint', 'access_request')");
  await env.ds.query('DELETE FROM complaints');
  directory = new Map();
  lookupCalls = [];
  identityDown = false;
  transport = fakeTransport();
  switchState.STAFF_VIEW_COMPLAINTS = false;
  setRecipientLookup(fakeLookup);
  setNoticeTransport(transport);
  setDataSource(writer);
});
afterEach(() => { setDataSource(env.ds); });

describe('COMPLAINT_RESOLVED', () => {
  it('goes to the Office Head and the Office Staff of that office, once each, and to nobody else', async () => {
    switchState.STAFF_VIEW_COMPLAINTS = true;
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    const staff = person(ROLES.OFFICE_STAFF, OFFICE_A);
    person(ROLES.OFFICE_HEAD, OFFICE_B);
    person(ROLES.OFFICE_STAFF, OFFICE_B);
    person(ROLES.SUPER_ADMIN, null);
    person(ROLES.EXECUTIVE, null);
    const complaint = await resolvedComplaint(OFFICE_A);
    const r = await noticeComplaintResolved(writer, complaint, opts());
    assert.equal(r.queued, 2);
    assert.deepEqual(transport.calls.map((m) => m.to).sort(), [head.email, staff.email].sort());
    assert.deepEqual(lookupCalls[0], { officeId: OFFICE_A, includeSuperAdmin: false }, 'Super Admins are never asked for');
    const stored = await rows();
    assert.deepEqual(stored.map((x) => x.status), ['SENT', 'SENT']);
    assert.ok(stored.every((x) => x.notice_key === `complaint:${complaint.complaint_id}:RESOLVED` && x.notice_type === 'COMPLAINT_RESOLVED' && x.office_id === OFFICE_A));
    assert.ok(stored.every((x) => x.idempotency_key === idempotencyKeyFor(x.recipient_account_id, x.notice_key)));
  });

  it('the text is the bell sentence plus a link, with the reference only: no citizen name, email, description or reply', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    const complaint = await resolvedComplaint(OFFICE_A);
    await noticeComplaintResolved(writer, complaint, opts());
    const [message] = transport.calls;
    assert.equal(message.subject, 'CCMS: complaint resolved');
    assert.ok(message.text.startsWith(`Complaint ${complaint.reference} was resolved.`));
    assert.ok(message.text.includes(`${BASE}/complaints`));
    assert.ok(message.text.includes(`${BASE}/settings/notifications`));
    for (const secret of [CITIZEN.name, CITIZEN.email, CITIZEN.description, 'We fixed it', 'Juana', 'citizen']) assert.equal(`${message.subject}\n${message.text}`.includes(secret), false, secret);
    const [{ body, subject }] = await rows();
    assert.equal(body, message.text);
    assert.equal(subject, message.subject);
    assert.equal(message.to, head.email);
  });

  it('Office Staff are left out while their complaints switch is off, and the Office Head still gets it', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    person(ROLES.OFFICE_STAFF, OFFICE_A);
    await noticeComplaintResolved(writer, await resolvedComplaint(), opts());
    assert.deepEqual(transport.calls.map((m) => m.to), [head.email]);
    assert.equal((await rows()).length, 1);
  });

  it('a second run for the same complaint sends nothing and adds no row', async () => {
    switchState.STAFF_VIEW_COMPLAINTS = true;
    person(ROLES.OFFICE_HEAD, OFFICE_A);
    person(ROLES.OFFICE_STAFF, OFFICE_A);
    const complaint = await resolvedComplaint();
    await noticeComplaintResolved(writer, complaint, opts());
    const again = await noticeComplaintResolved(writer, complaint, opts());
    assert.equal(again.queued, 0);
    assert.equal(again.existing, 2);
    assert.equal(transport.calls.length, 2);
    assert.equal((await rows()).length, 2);
    const job = await runNoticeEmailJob(writer, opts());
    assert.equal(transport.calls.length, 2, 'the daily job does not send it again either');
    assert.equal(job.sent, 0);
  });

  it('a person who switched this type off is recorded SKIPPED_OFF and never emailed, even if they switch it back on later', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A, { email_enabled: { ...ALL_ON, COMPLAINT_RESOLVED: false } });
    const complaint = await resolvedComplaint();
    await noticeComplaintResolved(writer, complaint, opts());
    assert.equal(transport.calls.length, 0);
    assert.deepEqual((await rows()).map((x) => x.status), ['SKIPPED_OFF']);
    head.email_enabled.COMPLAINT_RESOLVED = true;
    await noticeComplaintResolved(writer, complaint, opts());
    await runNoticeEmailJob(writer, opts());
    assert.equal(transport.calls.length, 0);
  });

  it('turning off a different type does not stop this one', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A, { email_enabled: { ...ALL_ON, HIGH_RISK: false, ACCESS_DECISION: false } });
    await noticeComplaintResolved(writer, await resolvedComplaint(), opts());
    assert.equal(transport.calls.length, 1);
  });

  it('an account with no email address is recorded NO_EMAIL and nothing is sent', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A, { email: null });
    await noticeComplaintResolved(writer, await resolvedComplaint(), opts());
    assert.equal(transport.calls.length, 0);
    assert.deepEqual((await rows()).map((x) => x.status), ['NO_EMAIL']);
  });

  it('the address is never stored: no column holds it and no row text has it', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    await noticeComplaintResolved(writer, await resolvedComplaint(), opts());
    const columns = (await env.ds.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'notice_emails'")).map((c) => c.column_name);
    assert.equal(columns.some((c) => /mail|address|to_/i.test(c) && c !== 'notice_email_id'), false, columns.join(','));
    assert.equal(JSON.stringify(await rows()).includes(head.email), false);
  });

  it('without PUBLIC_BASE_URL nothing is queued (no email without a working link)', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A);
    const r = await noticeComplaintResolved(writer, await resolvedComplaint(), { ...opts(), env: {} });
    assert.equal(r.skipped, 'NO_BASE_URL');
    assert.equal((await rows()).length, 0);
    assert.equal(composeNotice('COMPLAINT_RESOLVED', { sentence: 'x', href: '/complaints' }, {}), null);
  });
});

describe('failures never block, and the daily job is the safety net', () => {
  it('Identity down at the event: no throw, nothing queued; the job then finds the complaint and sends once', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    const complaint = await resolvedComplaint();
    identityDown = true;
    const r = await noticeComplaintResolved(writer, complaint, opts());
    assert.equal(r.skipped, 'IDENTITY_UNAVAILABLE');
    assert.equal((await rows()).length, 0);
    identityDown = false;
    const job = await runNoticeEmailJob(writer, opts());
    assert.equal(job.swept_complaints, 1);
    assert.deepEqual(transport.calls.map((m) => m.to), [head.email]);
    const again = await runNoticeEmailJob(writer, opts());
    assert.equal(again.swept_complaints, 0);
    assert.equal(transport.calls.length, 1);
  });

  it('the sweep ignores seeded demo complaints and complaints older than two days', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A);
    await resolvedComplaint(OFFICE_A, { seeded: true });
    await resolvedComplaint(OFFICE_A, { resolvedAt: new Date(Date.now() - 3 * 86_400_000) });
    const job = await runNoticeEmailJob(writer, opts());
    assert.equal(job.swept_complaints, 0);
    assert.equal(transport.calls.length, 0);
  });

  it('a failed send waits as PENDING, the job retries it with the same key, and it is sent once', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    transport = fakeTransport(['retry']);
    setNoticeTransport(transport);
    await noticeComplaintResolved(writer, await resolvedComplaint(), opts());
    let [row] = await rows();
    assert.equal(row.status, 'PENDING');
    assert.equal(row.last_error_code, 'TIMEOUT');
    assert.equal(row.attempts, 1);
    const early = await runNoticeEmailJob(writer, opts({ now: new Date(Date.now() + 60_000) }));
    assert.equal(early.due, 0, 'not due yet');
    const later = await runNoticeEmailJob(writer, opts({ now: new Date(Date.now() + 3_600_000) }));
    assert.equal(later.sent, 1);
    [row] = await rows();
    assert.equal(row.status, 'SENT');
    assert.equal(row.attempts, 2);
    assert.equal(transport.calls.length, 2);
    assert.equal(transport.calls[0].idempotencyKey, transport.calls[1].idempotencyKey);
    assert.equal(transport.calls[1].to, head.email);
  });

  it('a refusal is final (FAILED); a transient failure gives up after five attempts', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A);
    transport = fakeTransport(['refuse']);
    setNoticeTransport(transport);
    await noticeComplaintResolved(writer, await resolvedComplaint(), opts());
    assert.equal((await rows())[0].status, 'FAILED');
    assert.equal((await rows())[0].last_error_code, 'HTTP_422');
    await env.ds.query('DELETE FROM notice_emails');
    await env.ds.query('DELETE FROM complaints'); // so the sweep does not pick up the first complaint again
    transport = fakeTransport(['retry', 'retry', 'retry', 'retry', 'retry', 'retry']);
    setNoticeTransport(transport);
    await noticeComplaintResolved(writer, await resolvedComplaint(), opts());
    for (let i = 1; i <= 6; i += 1) await runNoticeEmailJob(writer, opts({ now: new Date(Date.now() + i * 3_600_000) }));
    const [row] = await rows();
    assert.equal(row.status, 'FAILED');
    assert.equal(row.attempts, 5);
  });

  it('Identity is asked again before every send: an opt-out, a deactivation, a move and a new address are all honoured on the retry', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    const moved = person(ROLES.OFFICE_HEAD, OFFICE_A);
    const gone = person(ROLES.OFFICE_HEAD, OFFICE_A);
    const changed = person(ROLES.OFFICE_HEAD, OFFICE_A);
    transport = fakeTransport(['retry', 'retry', 'retry', 'retry']);
    setNoticeTransport(transport);
    await noticeComplaintResolved(writer, await resolvedComplaint(), opts());
    assert.deepEqual((await rows()).map((r) => r.status), ['PENDING', 'PENDING', 'PENDING', 'PENDING']);
    head.email_enabled.COMPLAINT_RESOLVED = false;
    moved.office_id = OFFICE_B;
    directory.delete(gone.account_id);
    changed.email = 'new.address@pup.example.edu';
    const job = await runNoticeEmailJob(writer, opts({ now: new Date(Date.now() + 3_600_000) }));
    assert.equal(job.sent, 1);
    const by = Object.fromEntries((await rows()).map((r) => [r.recipient_account_id, r]));
    assert.equal(by[head.account_id].status, 'SKIPPED_OFF');
    assert.equal(by[moved.account_id].status, 'NO_EMAIL');
    assert.equal(by[moved.account_id].last_error_code, 'NOT_ELIGIBLE');
    assert.equal(by[gone.account_id].last_error_code, 'NOT_ELIGIBLE');
    assert.equal(by[changed.account_id].status, 'SENT');
    assert.equal(transport.calls.at(-1).to, 'new.address@pup.example.edu');
  });

  it('a staff member whose switch went off before the retry is not emailed', async () => {
    switchState.STAFF_VIEW_COMPLAINTS = true;
    person(ROLES.OFFICE_STAFF, OFFICE_A);
    transport = fakeTransport(['retry']);
    setNoticeTransport(transport);
    await noticeComplaintResolved(writer, await resolvedComplaint(), opts());
    switchState.STAFF_VIEW_COMPLAINTS = false;
    await runNoticeEmailJob(writer, opts({ now: new Date(Date.now() + 3_600_000) }));
    assert.equal((await rows())[0].status, 'NO_EMAIL');
    assert.equal(transport.calls.length, 1);
  });

  it('Identity down on the retry keeps the row PENDING and counts the attempt', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A);
    transport = fakeTransport(['retry']);
    setNoticeTransport(transport);
    await noticeComplaintResolved(writer, await resolvedComplaint(), opts());
    identityDown = true;
    await runNoticeEmailJob(writer, opts({ now: new Date(Date.now() + 3_600_000) }));
    const [row] = await rows();
    assert.equal(row.status, 'PENDING');
    assert.equal(row.last_error_code, 'IDENTITY_UNAVAILABLE');
    assert.equal(transport.calls.length, 1);
  });

  it('SMTP (no idempotency): a send that started and was never recorded is not repeated; a person reviews it', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A);
    const smtp = fakeTransport([], { idempotent: false });
    setNoticeTransport(smtp);
    await noticeComplaintResolved(writer, await resolvedComplaint(), { ...opts(), transport: { ...smtp, send: async () => { throw new Error('worker died'); } } });
    await env.ds.query("UPDATE notice_emails SET status = 'PENDING', last_error_code = 'SEND_STARTED', next_retry_at = now() - interval '1 minute'");
    const result = await attemptNotice(writer, (await rows())[0].notice_email_id, { transport: smtp, gate: fakeGate });
    assert.equal(result, 'FAILED');
    assert.equal((await rows())[0].last_error_code, 'UNCERTAIN_OUTCOME');
    assert.equal(smtp.calls.length, 0);
  });

  it('with no mail provider configured nothing is sent and no attempt is counted', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A);
    const off = { configured: false, idempotent: true, send: async () => { throw new Error('should not send'); } };
    await noticeComplaintResolved(writer, await resolvedComplaint(), { ...opts(), transport: off });
    const [row] = await rows();
    assert.equal(row.status, 'PENDING');
    assert.equal(row.attempts, 0);
    assert.deepEqual(await runNoticeEmailJob(writer, { ...opts(), transport: off }), { swept_complaints: 0, swept_access: 0, swept_other: 0, due: 0, sent: 0, pending: 0, failed: 0, skipped: 0, not_configured: 1 });
  });
});

describe('ACCESS_DECISION', () => {
  it('goes only to the person who asked, for each of the four answers, with the bell sentence and a link', async () => {
    const asker = person(ROLES.OFFICE_STAFF, OFFICE_A);
    person(ROLES.SUPER_ADMIN, null);
    person(ROLES.OFFICE_HEAD, OFFICE_A);
    for (const action of ACCESS_ACTIONS) {
      transport.calls.length = 0;
      const ev = answer(action, asker.account_id);
      const r = await noticeAccessDecision(writer, ev, opts());
      assert.equal(r.queued, 1, action);
      assert.deepEqual(lookupCalls.at(-1), { accountId: asker.account_id });
      assert.deepEqual(transport.calls.map((m) => m.to), [asker.email], action);
      const text = transport.calls[0].text;
      assert.ok(text.startsWith(ACCESS_TEXT[action]('Reports per person', ev.after_value, action === 'ACCESS_GRANTED' ? { where: 'Reports (your own report by person)' } : null).split(' You can now')[0]) || text.includes('Reports per person'), action);
      assert.ok(text.includes(`${BASE}/${action === 'ACCESS_GRANTED' ? 'reports' : 'access'}`), `${action} link`);
      assert.equal(transport.calls[0].subject, 'CCMS: access request update');
      const stored = (await rows()).find((x) => x.notice_key === `access:${ev.audit_id}`);
      assert.equal(stored.notice_type, 'ACCESS_DECISION');
      assert.equal(stored.recipient_account_id, asker.account_id);
    }
  });

  it('a second run for the same answer sends nothing; a new answer to the same person is a new email', async () => {
    const asker = person(ROLES.OFFICE_HEAD, OFFICE_A);
    const ev = answer('ACCESS_DENIED', asker.account_id);
    await noticeAccessDecision(writer, ev, opts());
    await noticeAccessDecision(writer, ev, opts());
    assert.equal(transport.calls.length, 1);
    await noticeAccessDecision(writer, answer('ACCESS_DENIED', asker.account_id), opts());
    assert.equal(transport.calls.length, 2);
  });

  it('respects the opt-out, a missing address, a Super Admin or an Executive as the asker, and unrelated events', async () => {
    const off = person(ROLES.OFFICE_STAFF, OFFICE_A, { email_enabled: { ...ALL_ON, ACCESS_DECISION: false } });
    const noMail = person(ROLES.OFFICE_STAFF, OFFICE_A, { email: '' });
    const admin = person(ROLES.SUPER_ADMIN, null);
    const exec = person(ROLES.EXECUTIVE, null);
    for (const who of [off, noMail, admin, exec]) await noticeAccessDecision(writer, answer('ACCESS_GRANTED', who.account_id), opts());
    assert.equal(transport.calls.length, 0);
    assert.deepEqual((await rows()).map((x) => x.status).sort(), ['NO_EMAIL', 'SKIPPED_OFF']);
    for (const bad of [
      { ...answer('ACCESS_REQUESTED', off.account_id) },
      { ...answer('ACCESS_GRANTED', off.account_id), entity_type: 'account' },
      { ...answer('ACCESS_GRANTED', 'not-a-uuid') },
      { audit_id: 'x', action: 'ACCESS_GRANTED', entity_type: 'access_request', after_value: null },
      null,
    ]) assert.equal((await noticeAccessDecision(writer, bad, opts())).queued, 0);
  });

  it('the sweep finds a recent answer whose email was missed, once', async () => {
    const asker = person(ROLES.OFFICE_STAFF, OFFICE_A);
    const ev = answer('ACCESS_GRANTED', asker.account_id);
    await env.ds.query(
      `INSERT INTO audit_log (audit_id, actor_user_id, actor_role, action, entity_type, entity_id, office_id, before_value, after_value, occurred_at)
       VALUES ($1,$2,'super_admin',$3,'access_request',$4,$5,NULL,$6::jsonb,now())`,
      [ev.audit_id, USERS.adminId, ev.action, randomUUID(), OFFICE_A, JSON.stringify(ev.after_value)],
    );
    const job = await runNoticeEmailJob(writer, opts());
    assert.equal(job.swept_access, 1);
    assert.deepEqual(transport.calls.map((m) => m.to), [asker.email]);
    assert.equal((await runNoticeEmailJob(writer, opts())).swept_access, 0);
  });
});

describe('wired into the real events', () => {
  const prepare = () => {
    process.env.PUBLIC_BASE_URL = BASE;
  };
  afterEach(() => { delete process.env.PUBLIC_BASE_URL; });

  it('resolving a complaint through the route queues and sends the staff emails after the answer', async () => {
    prepare();
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    setDataSource(env.ds);
    setDeadlineProvider(async () => new Date(Date.now() + 5 * 86_400_000).toISOString());
    const id = randomUUID();
    await env.ds.query(
      `INSERT INTO complaints (complaint_id, reference, office_id, category, description, complainant_name, complainant_email, status, created_at, acknowledged_at, acknowledged_by, due_at)
       VALUES ($1,'CMP-20261218-ABCD-EFGH-JKMN-PQRS',$2,'DELAYED_SERVICE','Waited.','Ana','ana@example.com','ACKNOWLEDGED',now(),now(),$3,now() + interval '3 days')`,
      [id, OFFICE_A, USERS.headA],
    );
    const res = await call(resolveRoute, req('POST', `/complaints/${id}/resolve`, { token: tokens.officeHeadA, body: { reply: 'Done.' } }), { params: { id } });
    assert.equal(res.status, 200);
    const stored = await waitFor(async () => (await rows()).find((x) => x.notice_type === 'COMPLAINT_RESOLVED' && x.status !== 'PENDING'));
    assert.ok(stored, 'a notice row appears');
    assert.equal(stored.recipient_account_id, head.account_id);
  });

  it('an access answer arriving as an audit event queues and sends the requester email; the sender still gets its normal answer', async () => {
    prepare();
    const asker = person(ROLES.OFFICE_HEAD, OFFICE_A);
    setDataSource(env.ds);
    const ev = event({ action: 'ACCESS_GRANTED', entity_type: 'access_request', entity_name: null, office_id: OFFICE_A, after_value: { account_id: asker.account_id, permission_key: 'EXPORT_CSV', ends_on: '2026-12-31' } });
    const res = await call(auditRoute, req('POST', '/audit-events', { key: SERVICE_KEY, body: ev }));
    assert.equal(res.status, 201);
    const stored = await waitFor(async () => (await rows()).find((x) => x.notice_key === `access:${ev.audit_id}`));
    assert.ok(stored);
    assert.equal(stored.recipient_account_id, asker.account_id);
    const again = await call(auditRoute, req('POST', '/audit-events', { key: SERVICE_KEY, body: ev }));
    assert.equal(again.status, 200, 're-sent event: stored false');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await rows()).filter((x) => x.notice_key === `access:${ev.audit_id}`).length, 1);
  });

  it('a mail or Identity failure never changes the audit answer', async () => {
    prepare();
    identityDown = true;
    setDataSource(env.ds);
    const res = await call(auditRoute, req('POST', '/audit-events', { key: SERVICE_KEY, body: event({ action: 'ACCESS_DENIED', entity_type: 'access_request', entity_name: null, after_value: { account_id: randomUUID(), permission_key: 'EXPORT_CSV' } }) }));
    assert.equal(res.status, 201);
  });
});

describe('the job route, the Identity client and the grants', () => {
  it('the cron route needs the secret and answers counts only', async () => {
    process.env.CRON_SECRET = 'cron-secret-for-tests';
    try {
      const denied = await call(noticeJobRoute, req('GET', '/jobs/notice-emails'));
      assert.equal(denied.status, 401);
      setDataSource(env.ds);
      const ok = await call(noticeJobRoute, req('GET', '/jobs/notice-emails', { headers: { authorization: 'Bearer cron-secret-for-tests' } }));
      assert.equal(ok.status, 200);
      assert.equal(ok.body.job, 'notice-emails');
      assert.ok(Object.values(ok.body).every((v) => typeof v === 'number' || v === 'notice-emails'));
    } finally {
      delete process.env.CRON_SECRET;
    }
  });

  it('the Identity client sends the service key and the right query, and fails closed on anything unexpected', async () => {
    const seen = [];
    const good = { items: [{ account_id: randomUUID(), role: 'office_head', office_id: OFFICE_A, email: 'a@b.test', email_enabled: ALL_ON }, { account_id: 'bad' }, { account_id: randomUUID(), role: 'office_head' }] };
    const make = (response) => createRecipientLookup({ env: { IDENTITY_URL: 'http://identity.test', SERVICE_KEY }, fetchImpl: async (url, init) => { seen.push({ url: String(url), key: init.headers['x-service-key'] }); return response(); } });
    const lookup = make(() => new Response(JSON.stringify(good), { status: 200 }));
    assert.equal((await lookup({ officeId: OFFICE_A, includeSuperAdmin: true })).length, 1, 'malformed items are dropped');
    assert.equal(seen[0].url, `http://identity.test/api/internal/notification-recipients?office_id=${OFFICE_A}&include_super_admin=true`);
    assert.equal(seen[0].key, SERVICE_KEY);
    await lookup({ accountId: good.items[0].account_id });
    assert.ok(seen[1].url.endsWith(`?account_id=${good.items[0].account_id}`));
    for (const response of [() => new Response('{}', { status: 500 }), () => new Response('not json', { status: 200 }), () => new Response(JSON.stringify({ items: 'x' }), { status: 200 }), () => { throw new Error('network'); }]) {
      await assert.rejects(make(response)({ accountId: randomUUID() }), RecipientLookupError);
    }
    await assert.rejects(createRecipientLookup({ env: {} })({ accountId: randomUUID() }), RecipientLookupError);
  });

  it('the runtime roles have exactly the access they need: the writer reads, adds and updates (never deletes); the reader only reads', async () => {
    const reader = createDataSource({ url: roleUrl(env.url, 'ccms_oversight_app'), entities, synchronize: false });
    await reader.initialize();
    try {
      const id = randomUUID();
      const insert = `INSERT INTO notice_emails (notice_email_id, recipient_account_id, notice_key, notice_type, status, subject, body, idempotency_key) VALUES ($1, $2, 'complaint:x:RESOLVED', 'COMPLAINT_RESOLVED', 'PENDING', 's', 'b', $3)`;
      await writer.query(insert, [id, randomUUID(), `k-${id}`]);
      await writer.query("UPDATE notice_emails SET status = 'SENT' WHERE notice_email_id = $1", [id]);
      assert.equal((await reader.query('SELECT status FROM notice_emails WHERE notice_email_id = $1', [id]))[0].status, 'SENT');
      await assert.rejects(writer.query('DELETE FROM notice_emails WHERE notice_email_id = $1', [id]), /permission denied/);
      await assert.rejects(reader.query("UPDATE notice_emails SET status = 'FAILED'"), /permission denied/);
      await assert.rejects(reader.query(insert, [randomUUID(), randomUUID(), 'k-2']), /permission denied/);
      await assert.rejects(writer.query("UPDATE notice_emails SET status = 'WHATEVER' WHERE notice_email_id = $1", [id]), /notice_emails_values_ck/);
      await assert.rejects(writer.query(insert, [randomUUID(), (await writer.query('SELECT recipient_account_id FROM notice_emails WHERE notice_email_id = $1', [id]))[0].recipient_account_id, 'k-3']), /notice_emails_recipient_key_uq/);
    } finally {
      await reader.destroy();
    }
  });
});
