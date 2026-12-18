// REV-06 Phase 2 (Oversight): COMPLAINT_ACKNOWLEDGED, STAFF_REPORT, CALENDAR_CHANGE and BUSY_DAY on the same notice_emails machinery.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { NOTICE_TYPE_LIST, ROLES, createDataSource, setDataSource } from 'ccms-shared';
import { POST as auditRoute } from '../src/app/api/audit-events/route.js';
import { POST as acknowledgeRoute } from '../src/app/api/complaints/[id]/acknowledge/route.js';
import { entities } from '../src/lib/entities/index.js';
import { setDeadlineProvider } from '../src/modules/complaints/handling.js';
import { RecipientLookupError, checkBusyDays, composeNotice, noticeBusyDay, noticeCalendarChange, noticeComplaintAcknowledged, noticeStaffReport, resetBusyChecks, runNoticeEmailJob, setNoticeTransport, setRecipientLookup } from '../src/modules/notifications/notice-emails.js';
import { OFFICE_A, OFFICE_B, SERVICE_KEY, USERS, call, event, fakeGate, req, roleUrl, setupTestEnv, switchState, tokens } from './helpers.js';

const BASE = 'https://ccms.example.test';
const ALL_ON = Object.fromEntries(NOTICE_TYPE_LIST.map((t) => [t, true]));
const NOW = new Date('2026-12-18T03:00:00Z'); // 11:00 in Manila

let env; let writer; let directory; let lookupCalls; let identityDown; let sent; let transport;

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
  const staffRoles = [ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF];
  const people = query.allOffices ? all.filter((p) => staffRoles.includes(p.role) && p.office_id) : all.filter((p) => staffRoles.includes(p.role) && p.office_id === query.officeId);
  return query.includeSuperAdmin ? [...people, ...all.filter((p) => p.role === ROLES.SUPER_ADMIN)] : people;
};
const opts = (extra = {}) => ({ env: { PUBLIC_BASE_URL: BASE }, gate: fakeGate, transport, now: NOW, ...extra });
const rows = async () => env.ds.query('SELECT * FROM notice_emails ORDER BY created_at, notice_email_id');
const waitFor = async (check, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const value = await check(); if (value) return value; await new Promise((r) => setTimeout(r, 25)); }
  return null;
};

async function complaint(officeId, status = 'ACKNOWLEDGED', { audited = true } = {}) {
  const id = randomUUID();
  const reference = `CMP-20261218-${id.slice(0, 4).toUpperCase().replace(/[01OIL]/g, 'A')}-ABCD-EFGH-JKMN`;
  await env.ds.query(
    `INSERT INTO complaints (complaint_id, reference, office_id, category, description, complainant_name, complainant_email, status, created_at, acknowledged_at, acknowledged_by, resolved_at, resolved_by, reply, due_at)
     VALUES ($1,$2,$3,'DELAYED_SERVICE','A private description.','Juana Citizen','juana@example.com',$4,$5,$6,$7,$8,$9,$10,$5::timestamptz + interval '5 days')`,
    [id, reference, officeId, status, new Date(NOW.getTime() - 3_600_000), status === 'RECEIVED' ? null : NOW, status === 'RECEIVED' ? null : USERS.headA,
      status === 'RESOLVED' ? NOW : null, status === 'RESOLVED' ? USERS.headA : null, status === 'RESOLVED' ? 'Done.' : null],
  );
  if (audited) {
    await env.ds.query(
      `INSERT INTO audit_log (audit_id, actor_user_id, actor_role, action, entity_type, entity_id, entity_name, office_id, before_value, after_value, occurred_at)
       VALUES ($1,$2,'office_head','COMPLAINT_ACKNOWLEDGED','complaint',$3,$4,$5,'{}'::jsonb,'{}'::jsonb,$6)`,
      [randomUUID(), USERS.headA, id, reference, officeId, NOW],
    );
  }
  return { complaint_id: id, reference, office_id: officeId };
}

async function calendarAudit(officeId, action = 'CALENDAR_EXCEPTION_ADDED', at = NOW) {
  const row = { audit_id: randomUUID(), action, entity_type: 'calendar_exception', office_id: officeId, before_value: null, after_value: { exception_type: 'SUSPENSION', exception_date: '2026-12-24' } };
  await env.ds.query(
    `INSERT INTO audit_log (audit_id, actor_user_id, actor_role, action, entity_type, entity_id, office_id, before_value, after_value, occurred_at)
     VALUES ($1,$2,'super_admin',$3,'calendar_exception',$4,$5,NULL,$6::jsonb,$7)`,
    [row.audit_id, USERS.adminId, action, randomUUID(), officeId, JSON.stringify(row.after_value), at],
  );
  return row;
}

async function seedVolume(officeId, { todayCount = 60, history = 25 } = {}) {
  const serviceId = randomUUID();
  const insert = (started) => env.ds.query(
    `INSERT INTO analytics_transactions (transaction_id, tracking_no, office_id, service_id, service_code, classification, client_type, standard_days, standard_hours, standard_minutes,
       started_at, ended_at, status, elapsed_working_minutes, is_compliant, variance_minutes, held_minutes, is_backdated, started_outside_hours, registry_status, started_by_user_id, event_version, is_seeded, received_at)
     VALUES ($1,$2,$3,$4,'SVC','SIMPLE','STUDENT',0,2,0,$5,$5,'COMPLETED',10,true,0,0,false,false,'NONE',$6,1,false,now())`,
    [randomUUID(), `PUP-${randomUUID().slice(0, 8)}`, officeId, serviceId, started, randomUUID()],
  );
  for (let day = 1; day <= history; day += 1) {
    for (let i = 0; i < 20 + (day % 5); i += 1) await insert(new Date(NOW.getTime() - day * 86_400_000));
  }
  for (let i = 0; i < todayCount; i += 1) await insert(new Date(NOW.getTime() - 60_000));
}

before(async () => {
  env = await setupTestEnv();
  writer = createDataSource({ url: roleUrl(env.url, 'ccms_logs_writer'), entities, synchronize: false });
  await writer.initialize();
});
after(async () => { setRecipientLookup(null); setNoticeTransport(null); setDeadlineProvider(null); await writer?.destroy(); await env?.teardown(); });
beforeEach(async () => {
  await env.ds.query('DELETE FROM notice_emails');
  await env.ds.query("DELETE FROM audit_log WHERE entity_type IN ('complaint', 'calendar_exception', 'personal_report')");
  await env.ds.query('DELETE FROM complaints');
  await env.ds.query('DELETE FROM analytics_transactions');
  directory = new Map(); lookupCalls = []; identityDown = false; sent = [];
  transport = { configured: true, idempotent: true, calls: sent, async send(m) { sent.push(m); return { providerMessageId: `m-${sent.length}` }; } };
  switchState.STAFF_VIEW_COMPLAINTS = false;
  resetBusyChecks();
  setRecipientLookup(fakeLookup);
  setNoticeTransport(transport);
  setDataSource(writer);
});
afterEach(() => { setDataSource(env.ds); delete process.env.PUBLIC_BASE_URL; });

describe('COMPLAINT_ACKNOWLEDGED', () => {
  it('goes to the Office Head and, while their switch is on, the Office Staff of that office; never Super Admin, other offices or the Executive', async () => {
    switchState.STAFF_VIEW_COMPLAINTS = true;
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    const staff = person(ROLES.OFFICE_STAFF, OFFICE_A);
    person(ROLES.OFFICE_HEAD, OFFICE_B); person(ROLES.SUPER_ADMIN, null); person(ROLES.EXECUTIVE, null);
    const c = await complaint(OFFICE_A);
    const r = await noticeComplaintAcknowledged(writer, c, opts());
    assert.equal(r.queued, 2);
    assert.deepEqual(sent.map((m) => m.to).sort(), [head.email, staff.email].sort());
    assert.equal(sent[0].subject, 'CCMS: complaint acknowledged');
    assert.ok(sent[0].text.startsWith(`Complaint ${c.reference} was acknowledged.`));
    for (const secret of ['Juana', 'juana@', 'private description']) assert.equal(sent[0].text.includes(secret), false);
    assert.deepEqual(lookupCalls[0], { officeId: OFFICE_A, includeSuperAdmin: false });
    const stored = await rows();
    assert.ok(stored.every((x) => x.notice_key === `complaint:${c.complaint_id}:ACKNOWLEDGED` && x.notice_type === 'COMPLAINT_ACKNOWLEDGED' && x.status === 'SENT'));
  });

  it('Office Staff are left out while the switch is off; a second run adds nothing; the opt-out for this type is honoured', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A, { email_enabled: { ...ALL_ON, COMPLAINT_ACKNOWLEDGED: false } });
    const staff = person(ROLES.OFFICE_STAFF, OFFICE_A);
    const c = await complaint(OFFICE_A);
    await noticeComplaintAcknowledged(writer, c, opts());
    assert.equal(sent.length, 0, 'head opted out of this type, staff switch is off');
    assert.deepEqual((await rows()).map((x) => [x.recipient_account_id, x.status]), [[head.account_id, 'SKIPPED_OFF']]);
    assert.equal(directory.has(staff.account_id), true);
    await noticeComplaintAcknowledged(writer, c, opts());
    assert.equal((await rows()).length, 1);
  });

  it('acknowledging through the route emails after the answer; resolving later is a different notice', async () => {
    process.env.PUBLIC_BASE_URL = BASE;
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    setDataSource(env.ds);
    setDeadlineProvider(async () => new Date(Date.now() + 5 * 86_400_000).toISOString());
    const c = await complaint(OFFICE_A, 'RECEIVED', { audited: false });
    const res = await call(acknowledgeRoute, req('POST', `/complaints/${c.complaint_id}/acknowledge`, { token: tokens.officeHeadA, body: {} }), { params: { id: c.complaint_id } });
    assert.equal(res.status, 200);
    const stored = await waitFor(async () => (await rows()).find((x) => x.notice_type === 'COMPLAINT_ACKNOWLEDGED' && x.status !== 'PENDING'));
    assert.ok(stored);
    assert.equal(stored.recipient_account_id, head.account_id);
  });

  it('the daily job finds an acknowledged complaint whose email was missed, once, and ignores one that is already resolved or has no real audit row', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A);
    const missed = await complaint(OFFICE_A);
    await complaint(OFFICE_A, 'RESOLVED');
    await complaint(OFFICE_A, 'ACKNOWLEDGED', { audited: false });
    const first = await runNoticeEmailJob(writer, opts());
    assert.equal(first.swept_other, 1);
    assert.deepEqual((await rows()).map((x) => x.notice_key), [`complaint:${missed.complaint_id}:ACKNOWLEDGED`]);
    await runNoticeEmailJob(writer, opts());
    assert.equal(sent.length, 1);
  });
});

describe('STAFF_REPORT', () => {
  const report = (over = {}) => ({ entity_id: randomUUID(), office_id: OFFICE_A, after_value: { person_name: 'Ana Staff', from: '2026-12-01', to: '2026-12-15' }, ...over });

  it('goes to the Office Head of that office only, with the bell sentence, the office name when Core gives it, and a link', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    person(ROLES.OFFICE_STAFF, OFFICE_A); person(ROLES.OFFICE_HEAD, OFFICE_B); person(ROLES.SUPER_ADMIN, null);
    const r = report();
    const res = await noticeStaffReport(writer, r, opts({ officeName: async () => 'Registrar' }));
    assert.equal(res.queued, 1);
    assert.deepEqual(sent.map((m) => m.to), [head.email]);
    assert.equal(sent[0].subject, 'CCMS: staff report published');
    assert.ok(sent[0].text.startsWith('Ana Staff published a Transaction Report for Registrar, 2026-12-01 to 2026-12-15.'));
    assert.ok(sent[0].text.includes(`${BASE}/reports/view?personal=${r.entity_id}`));
    assert.equal((await rows())[0].notice_key, `staff_report:${r.entity_id}`);
  });

  it('without an office name it says "your office"; a second call adds nothing; bad input is ignored; the opt-out is honoured', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A, { email_enabled: { ...ALL_ON, STAFF_REPORT: false } });
    const r = report();
    await noticeStaffReport(writer, r, opts({ officeName: async () => null }));
    assert.equal(sent.length, 0);
    assert.equal((await rows())[0].status, 'SKIPPED_OFF');
    directory.get(head.account_id).email_enabled.STAFF_REPORT = true;
    await noticeStaffReport(writer, r, opts({ officeName: async () => null }));
    assert.equal((await rows()).length, 1, 'still one row, never emailed later');
    const other = report();
    await noticeStaffReport(writer, other, opts({ officeName: async () => null }));
    assert.ok(sent[0].text.includes('for your office,'));
    for (const bad of [null, {}, report({ entity_id: 'x' }), report({ office_id: 'x' }), report({ after_value: {} })]) assert.equal((await noticeStaffReport(writer, bad, opts())).queued, 0);
  });
});

describe('CALENDAR_CHANGE', () => {
  it('an office entry goes to the Head and Staff of that office only', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A); const staff = person(ROLES.OFFICE_STAFF, OFFICE_A);
    person(ROLES.OFFICE_HEAD, OFFICE_B); person(ROLES.SUPER_ADMIN, null);
    const row = await calendarAudit(OFFICE_A);
    const res = await noticeCalendarChange(writer, row, opts());
    assert.equal(res.queued, 2);
    assert.deepEqual(sent.map((m) => m.to).sort(), [head.email, staff.email].sort());
    assert.equal(sent[0].subject, 'CCMS: calendar change');
    assert.ok(sent[0].text.startsWith('Calendar: Suspension added for 2026-12-24.') || sent[0].text.startsWith('Calendar: '));
    assert.equal((await rows())[0].notice_key, `calendar:${row.audit_id}`);
  });

  it('a campus-wide entry asks Identity for every office and says "(whole campus)"; Super Admins are never asked for', async () => {
    const a = person(ROLES.OFFICE_HEAD, OFFICE_A); const b = person(ROLES.OFFICE_STAFF, OFFICE_B); person(ROLES.SUPER_ADMIN, null);
    const row = await calendarAudit(null, 'CALENDAR_EXCEPTION_REMOVED');
    await noticeCalendarChange(writer, row, opts());
    assert.deepEqual(lookupCalls[0], { allOffices: true, includeSuperAdmin: false });
    assert.deepEqual(sent.map((m) => m.to).sort(), [a.email, b.email].sort());
    assert.ok(sent[0].text.includes('(whole campus)'));
    assert.ok(sent[0].text.includes('removed'));
  });

  it('other events, a missing audit id, and Identity down are all quiet; the opt-out is honoured', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A, { email_enabled: { ...ALL_ON, CALENDAR_CHANGE: false } });
    const row = await calendarAudit(OFFICE_A);
    assert.equal((await noticeCalendarChange(writer, { ...row, action: 'OFFICE_CREATED' }, opts())).queued, 0);
    assert.equal((await noticeCalendarChange(writer, { ...row, entity_type: 'office' }, opts())).queued, 0);
    assert.equal((await noticeCalendarChange(writer, { ...row, audit_id: undefined }, opts())).queued, 0);
    identityDown = true;
    assert.equal((await noticeCalendarChange(writer, row, opts())).queued, 0);
    identityDown = false;
    await noticeCalendarChange(writer, row, opts());
    assert.equal(sent.length, 0);
    assert.equal((await rows())[0].status, 'SKIPPED_OFF');
  });

  it('an audit event arriving at the route queues the emails; the job finds a missed one', async () => {
    process.env.PUBLIC_BASE_URL = BASE;
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    setDataSource(env.ds);
    const ev = event({ action: 'CALENDAR_EXCEPTION_ADDED', entity_type: 'calendar_exception', office_id: OFFICE_A, before_value: null, after_value: { exception_type: 'HOLIDAY', exception_date: '2026-12-25' }, occurred_at: NOW.toISOString() });
    const res = await call(auditRoute, req('POST', '/audit-events', { key: SERVICE_KEY, body: ev }));
    assert.equal(res.status, 201);
    const stored = await waitFor(async () => (await rows()).find((x) => x.notice_key === `calendar:${ev.audit_id}`));
    assert.ok(stored);
    assert.equal(stored.recipient_account_id, head.account_id);
    const missed = await calendarAudit(OFFICE_A);
    setDataSource(writer);
    const job = await runNoticeEmailJob(writer, opts());
    assert.ok(job.swept_other >= 1);
    assert.ok((await rows()).some((x) => x.notice_key === `calendar:${missed.audit_id}`));
  });
});

describe('BUSY_DAY', () => {
  it('the Office Head of the busy office is emailed with the bell sentence; nobody else; once per day', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    person(ROLES.OFFICE_STAFF, OFFICE_A); person(ROLES.OFFICE_HEAD, OFFICE_B); person(ROLES.SUPER_ADMIN, null);
    await seedVolume(OFFICE_A);
    const res = await noticeBusyDay(writer, OFFICE_A, opts());
    assert.equal(res.queued, 1);
    assert.deepEqual(sent.map((m) => m.to), [head.email]);
    assert.equal(sent[0].subject, 'CCMS: unusually busy day');
    assert.ok(sent[0].text.startsWith('Many more requests than usual today:'));
    assert.equal((await rows())[0].notice_key, `volume:${OFFICE_A}:2026-12-18`);
    await noticeBusyDay(writer, OFFICE_A, opts());
    assert.equal(sent.length, 1);
  });

  it('a normal day or too little history says nothing', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A);
    await seedVolume(OFFICE_A, { todayCount: 22 });
    assert.equal((await noticeBusyDay(writer, OFFICE_A, opts())).queued, 0);
    await env.ds.query('DELETE FROM analytics_transactions');
    await seedVolume(OFFICE_A, { history: 5 });
    assert.equal((await noticeBusyDay(writer, OFFICE_A, opts())).queued, 0);
    assert.equal(sent.length, 0);
  });

  it('the after-ingest check runs at most once per office in ten minutes, and the job sweep covers every office', async () => {
    person(ROLES.OFFICE_HEAD, OFFICE_A);
    await seedVolume(OFFICE_A, { todayCount: 22 });
    await checkBusyDays(writer, [OFFICE_A, OFFICE_A, 'not-an-id'], opts());
    assert.equal(lookupCalls.length, 0, 'nothing busy, so Identity is not asked');
    await env.ds.query('DELETE FROM analytics_transactions');
    await seedVolume(OFFICE_A);
    await checkBusyDays(writer, [OFFICE_A], opts());
    assert.equal(sent.length, 0, 'checked a moment ago');
    resetBusyChecks();
    await checkBusyDays(writer, [OFFICE_A], opts());
    assert.equal(sent.length, 1);
    resetBusyChecks();
    await env.ds.query('DELETE FROM notice_emails');
    const job = await runNoticeEmailJob(writer, opts());
    assert.equal(job.swept_other, 1);
  });
});

describe('content and eligibility for the new types', () => {
  it('every new type has its own subject and needs a base URL', () => {
    const subjects = new Set();
    for (const type of ['COMPLAINT_ACKNOWLEDGED', 'STAFF_REPORT', 'CALENDAR_CHANGE', 'BUSY_DAY']) {
      const made = composeNotice(type, { sentence: 'x.', href: '/' }, { PUBLIC_BASE_URL: BASE });
      assert.ok(made?.subject.startsWith('CCMS: '));
      subjects.add(made.subject);
      assert.equal(composeNotice(type, { sentence: 'x.', href: '/' }, {}), null);
    }
    assert.equal(subjects.size, 4);
  });

  it('a person who moved office or became Office Staff before the retry is no longer emailed for the Office-Head-only types', async () => {
    const head = person(ROLES.OFFICE_HEAD, OFFICE_A);
    const failing = { ...transport, async send(m) { sent.push(m); throw Object.assign(new Error('slow'), { code: 'TIMEOUT', retryable: true, name: 'TransportError' }); } };
    await seedVolume(OFFICE_A);
    await noticeBusyDay(writer, OFFICE_A, opts({ transport: failing }));
    assert.equal((await rows())[0].status, 'PENDING');
    directory.set(head.account_id, { ...head, role: ROLES.OFFICE_STAFF });
    sent.length = 0;
    await runNoticeEmailJob(writer, opts({ now: new Date(NOW.getTime() + 20 * 60_000) }));
    assert.equal(sent.length, 0);
    assert.equal((await rows())[0].status, 'NO_EMAIL');
  });
});
