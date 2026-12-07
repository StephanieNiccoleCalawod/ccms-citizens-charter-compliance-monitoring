// DEF-10 B to F and DEF-11 (final handoff, 12/07/2026): the 16-character reference, the safe status page, recovery, the complaint emails,
// the Office Head's masked contact details and "no reference in a log". Real database as the runtime role; Core and the mail provider are stand-ins.
process.env.COMPLAINT_REQUIRE_TRACKING = 'false';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { ROLES, TransportError, createDataSource, createMemoryStore, createRateLimiter, setDataSource } from 'ccms-shared';
import { POST as recoverRoute } from '../src/app/api/complaints/recover/route.js';
import { GET as statusGet, POST as statusPost } from '../src/app/api/complaints/status/route.js';
import { entities } from '../src/lib/entities/index.js';
import { composeEmail, emailKey, runComplaintEmailJob } from '../src/modules/complaints/emails.js';
import { fileComplaint, isLegacyReference, isNewReference, isReference, makeReference, normalizeReference, setLimiters } from '../src/modules/complaints/complaints.js';
import { acknowledgeComplaint, complaintDto, getComplaint, listComplaints, maskEmail, maskName, resolveComplaint, setDeadlineProvider } from '../src/modules/complaints/handling.js';
import { RECOVERY_MESSAGE, recoverReferences, setRecoveryCooldown, validateRecoveryEmail } from '../src/modules/complaints/recovery.js';
import { OFFICE_A, USERS, call, req, roleUrl, setupTestEnv } from './helpers.js';

const good = (over = {}) => ({ office_id: OFFICE_A, category: 'DELAYED_SERVICE', description: 'Waited three weeks for a certificate.', ...over });
const active = async () => true;
const head = { id: USERS.headA, role: ROLES.OFFICE_HEAD, officeId: OFFICE_A };
const admin = { id: USERS.adminId, role: ROLES.SUPER_ADMIN, officeId: null };
const staff = { id: USERS.staffA, role: ROLES.OFFICE_STAFF, officeId: OFFICE_A };
const exec = { id: USERS.execId, role: ROLES.EXECUTIVE, officeId: null };
const NEW_RE = /^CMP-\d{8}(-[A-HJKMNP-Z2-9]{4}){4}$/;

/** A stand-in for the mail provider. `plan` = a list of outcomes per call: 'ok', 'retry' (retryable failure), 'refuse' (final failure). */
function fakeTransport(plan = []) {
  const calls = [];
  return {
    configured: true,
    idempotent: true,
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

describe('the reference (DEF-10 B)', () => {
  it('is 16 random characters in four groups; 100,000 are unique; the alphabet has no look-alikes', () => {
    const day = new Date('2026-12-07T00:00:00Z');
    const seen = new Set();
    for (let i = 0; i < 100_000; i += 1) {
      const r = makeReference(day);
      if (!NEW_RE.test(r)) assert.fail(`bad shape ${r}`);
      seen.add(r);
    }
    assert.equal(seen.size, 100_000);
    assert.ok(![...seen].some((r) => /[01OIL]/.test(r.slice(13))));
    assert.equal(makeReference(day).length, 'CMP-20261207-XXXX-XXXX-XXXX-XXXX'.length);
  });

  it('accepts both formats and tells them apart; anything else is not a reference', () => {
    assert.ok(isNewReference('CMP-20261207-ABCD-EFGH-JKMN-PQRS') && isReference('CMP-20261207-ABCD-EFGH-JKMN-PQRS'));
    assert.ok(isLegacyReference('CMP-20261113-ABCDEF') && isReference('CMP-20261113-ABCDEF'));
    for (const bad of ['', null, undefined, 'CMP-20261207-ABCD-EFGH-JKMN', 'CMP-20261207-ABCD-EFGH-JKMN-PQRO', 'CMP-20261207-ABCDEFGHJKMNPQRS', 'CMP-2026120-ABCDEF', "x'; DROP TABLE complaints;--"]) assert.equal(isReference(bad), false, String(bad));
  });

  it('normalizes what a person types: case, spaces and missing hyphens', () => {
    const want = 'CMP-20261207-ABCD-EFGH-JKMN-PQRS';
    for (const typed of [want, want.toLowerCase(), ' cmp-20261207-abcd-efgh-jkmn-pqrs ', 'CMP 20261207 ABCD EFGH JKMN PQRS', 'CMP20261207ABCDEFGHJKMNPQRS']) assert.equal(normalizeReference(typed), want, typed);
    assert.equal(normalizeReference('cmp-20261113-abcdef'), 'CMP-20261113-ABCDEF');
    assert.equal(isReference(normalizeReference('hello')), false);
  });
});

describe('masking (DEF-11)', () => {
  it('masks names: every word keeps its first letter', () => {
    assert.equal(maskName('Juan Dela Cruz'), 'J*** D*** C***');
    assert.equal(maskName('Ana'), 'A***');
    assert.equal(maskName('  Jo   Ng '), 'J*** N***');
    assert.equal(maskName('É'), 'É***');
    for (const empty of [null, undefined, '', '   ']) assert.equal(maskName(empty), null);
  });
  it('masks emails: first letter of the part before @, first label of the domain, and the ending kept', () => {
    assert.equal(maskEmail('juan@gmail.com'), 'j***@g***.com');
    assert.equal(maskEmail('a@b.co'), 'a***@b***.co');
    assert.equal(maskEmail('maria.santos@iskolar.pup.edu.ph'), 'm***@i***.ph');
    assert.equal(maskEmail('x@localhost'), 'x***@l***');
    for (const bad of [null, undefined, '', 'nope', '@x.com', 'a@']) assert.equal(maskEmail(bad), null, String(bad));
  });
  it('never leaves the original in the masked text', () => {
    const masked = `${maskName('Juan Dela Cruz')} ${maskEmail('juan.delacruz@gmail.com')}`;
    assert.ok(!/uan|ela|ruz|delacruz|gmail/.test(masked));
  });
});

describe('complaints on a real database', () => {
  let env;
  let writer;
  const logs = [];
  const realConsole = {};
  const quiet = () => { for (const level of ['log', 'warn', 'error', 'info']) { realConsole[level] = console[level]; console[level] = (...args) => { logs.push(args.map(String).join(' ')); }; } };
  const loud = () => { for (const level of Object.keys(realConsole)) console[level] = realConsole[level]; };
  const noReferenceInLogs = (...needles) => { const text = logs.join('\n'); for (const n of needles) assert.ok(!text.includes(n), `a log line contains ${n}`); };

  before(async () => {
    env = await setupTestEnv();
    writer = createDataSource({ url: roleUrl(env.url, 'ccms_logs_writer'), entities, synchronize: false });
    await writer.initialize();
  });
  after(async () => { setLimiters(null); setRecoveryCooldown(null); setDeadlineProvider(null); await writer?.destroy(); await env?.teardown(); });
  beforeEach(async () => {
    await env.ds.query('DELETE FROM complaint_emails');
    await env.ds.query("DELETE FROM audit_log WHERE entity_type = 'complaint'");
    await env.ds.query('DELETE FROM complaints');
    setDataSource(writer);
    setLimiters({ file: createRateLimiter({ store: createMemoryStore() }), status: createRateLimiter({ store: createMemoryStore() }), recover: createRateLimiter({ store: createMemoryStore() }), miss: createRateLimiter({ store: createMemoryStore() }) });
    setRecoveryCooldown(createRateLimiter({ store: createMemoryStore() }));
    setDeadlineProvider(async () => new Date('2026-12-14T08:00:00Z').toISOString());
    process.env.CORE_URL = 'http://core.test';
    process.env.SERVICE_KEY = 'test-service-key-0123456789';
    delete process.env.PUBLIC_SITE_URL;
    logs.length = 0;
  });

  const post = (path, body, headers = {}) => req('POST', path, { body, headers });
  const lookup = (reference, headers = {}) => call(statusPost, post('/complaints/status', { reference }, headers));
  const file = (over = {}, options = {}) => fileComplaint(writer, good(over), { isActiveOffice: active, transport: fakeTransport(), ...options });
  const row = async (reference) => (await env.ds.query('SELECT * FROM complaints WHERE reference = $1', [reference]))[0];
  const emails = async () => env.ds.query('SELECT kind, status, attempts, last_error, idempotency_key FROM complaint_emails ORDER BY kind');

  describe('the status page (DEF-10 C)', () => {
    it('a new reference shows status, filed date, due date and nothing else; the reply only once resolved', async () => {
      const made = await file({ name: 'Secret Name', email: 'secret@example.com', description: 'A private description.' });
      assert.match(made.reference, NEW_RE);
      const open = await lookup(made.reference);
      assert.equal(open.status, 200);
      assert.deepEqual(Object.keys(open.body).sort(), ['due_at', 'filed_at', 'reference', 'reply', 'status']);
      assert.equal(open.body.status, 'RECEIVED');
      assert.equal(open.body.reply, null);
      assert.ok(open.body.filed_at);
      assert.equal(open.headers.get('cache-control'), 'no-store');

      const id = (await row(made.reference)).complaint_id;
      await env.ds.query(`UPDATE complaints SET status = 'RESOLVED', acknowledged_at = now(), acknowledged_by = $2, resolved_at = now(), resolved_by = $2, reply = 'We fixed it.', due_at = now() WHERE complaint_id = $1`, [id, USERS.headA]);
      const done = await lookup(made.reference.toLowerCase());
      assert.deepEqual(Object.keys(done.body).sort(), ['due_at', 'filed_at', 'reference', 'reply', 'status']);
      assert.equal(done.body.reply, 'We fixed it.');
      const text = JSON.stringify(done.body);
      for (const secret of ['Secret Name', 'secret@example.com', 'A private description.', USERS.headA, id, OFFICE_A]) assert.ok(!text.includes(secret), `leaks ${secret}`);
    });

    it('an old 6-character reference shows the status only, even when resolved with a reply', async () => {
      const id = randomUUID();
      await env.ds.query(`INSERT INTO complaints (complaint_id, reference, office_id, category, description, status, created_at, acknowledged_at, resolved_at, reply, due_at)
        VALUES ($1, 'CMP-20261113-ABCDEF', $2, 'OTHER', 'x', 'RESOLVED', now(), now(), now(), 'Private reply', now())`, [id, OFFICE_A]);
      const r = await lookup('CMP-20261113-ABCDEF');
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { reference: 'CMP-20261113-ABCDEF', status: 'RESOLVED' });
    });

    it('GET ?ref= still works for the old page but answers the status only, so a reference in a URL cannot be used to read a reply', async () => {
      const made = await file();
      const id = (await row(made.reference)).complaint_id;
      await env.ds.query(`UPDATE complaints SET status = 'RESOLVED', acknowledged_at = now(), resolved_at = now(), reply = 'Private reply' WHERE complaint_id = $1`, [id]);
      const r = await call(statusGet, req('GET', `/complaints/status?ref=${encodeURIComponent(made.reference)}`));
      assert.deepEqual(r.body, { reference: made.reference, status: 'RESOLVED' });
    });

    it('an unknown, malformed or missing reference gets the same 404 with no hint', async () => {
      const unknown = await lookup('CMP-20261207-ABCD-EFGH-JKMN-PQRS');
      assert.equal(unknown.status, 404);
      for (const typed of ["' OR 1=1 --", '', 'CMP-20261207-ABCD-EFGH-JKMN', 12345, null, { $ne: 1 }]) {
        const r = await lookup(typed);
        assert.equal(r.status, 404, JSON.stringify(typed));
        assert.deepEqual(r.body.error.code, unknown.body.error.code);
        assert.deepEqual(r.body.error.message, unknown.body.error.message);
      }
    });

    it('a back-off after repeated misses: only misses count, and the answer is then 429', async () => {
      process.env.COMPLAINT_MISS_LIMIT = '3';
      try {
        const made = await file();
        const h = { 'x-forwarded-for': '198.51.100.9' };
        for (let i = 0; i < 5; i += 1) assert.equal((await lookup(made.reference, h)).status, 200); // hits do not count
        for (let i = 0; i < 3; i += 1) assert.equal((await lookup('CMP-20261207-ABCD-EFGH-JKMN-PQRS', h)).status, 404);
        const blocked = await lookup(made.reference, h);
        assert.equal(blocked.status, 429);
        assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
        assert.equal((await lookup(made.reference, { 'x-forwarded-for': '203.0.113.77' })).status, 200); // another address is not affected
      } finally { delete process.env.COMPLAINT_MISS_LIMIT; }
    });
  });

  describe('recovery (DEF-10 D)', () => {
    it('the answer is the same for a known and an unknown address; a bad address is the same 400 for everyone', async () => {
      await file({ email: 'known@example.com' });
      const known = await call(recoverRoute, post('/complaints/recover', { email: 'known@example.com' }));
      const unknown = await call(recoverRoute, post('/complaints/recover', { email: 'nobody@example.com' }));
      assert.equal(known.status, 202);
      assert.deepEqual(known.body, { message: RECOVERY_MESSAGE });
      assert.deepEqual(unknown.body, known.body);
      assert.equal(unknown.status, known.status);
      assert.equal((await call(recoverRoute, post('/complaints/recover', { email: 'not-an-email' }))).status, 400);
      assert.equal((await call(recoverRoute, post('/complaints/recover', {}))).status, 400);
    });

    it('sends only to the address stored on the complaint, lists recent references as fragment links, and nothing for an unknown address', async () => {
      process.env.PUBLIC_SITE_URL = 'https://ccms.example.test/';
      const a = await file({ email: 'known@example.com', description: 'First complaint.' });
      const b = await file({ email: 'Known@Example.com', description: 'Second complaint.' });
      await file({ email: 'other@example.com', description: 'Someone else.' });
      const transport = fakeTransport();
      assert.equal(await recoverReferences(writer, 'nobody@example.com', { transport }), 'NO_MATCH');
      assert.equal(transport.calls.length, 0);
      assert.equal(await recoverReferences(writer, 'known@example.com', { transport, now: new Date('2026-12-07T10:00:00Z') }), 'SENT');
      assert.equal(transport.calls.length, 1);
      const [mail] = transport.calls;
      assert.equal(mail.to, 'known@example.com');
      assert.ok(mail.text.includes(a.reference) && mail.text.includes(b.reference));
      assert.ok(mail.text.includes(`https://ccms.example.test/complaint/status#ref=${a.reference}`));
      assert.ok(!mail.text.includes('?ref=') && !mail.text.includes('other@example.com'));
      assert.match(mail.idempotencyKey, /^recover:/);
    });

    it('a cooldown per address stops repeated sends without changing the answer', async () => {
      await file({ email: 'known@example.com' });
      setRecoveryCooldown(createRateLimiter({ store: createMemoryStore() }));
      process.env.COMPLAINT_RECOVER_PER_EMAIL = '1';
      try {
        const transport = fakeTransport();
        assert.equal(await recoverReferences(writer, 'known@example.com', { transport }), 'SENT');
        assert.equal(await recoverReferences(writer, 'known@example.com', { transport }), 'COOLDOWN');
        assert.equal(transport.calls.length, 1);
      } finally { delete process.env.COMPLAINT_RECOVER_PER_EMAIL; }
    });

    it('the route is rate limited per client address', async () => {
      process.env.COMPLAINT_RECOVER_LIMIT = '2';
      try {
        const h = { 'x-forwarded-for': '198.51.100.20' };
        assert.equal((await call(recoverRoute, post('/complaints/recover', { email: 'a@example.com' }, h))).status, 202);
        assert.equal((await call(recoverRoute, post('/complaints/recover', { email: 'a@example.com' }, h))).status, 202);
        const third = await call(recoverRoute, post('/complaints/recover', { email: 'a@example.com' }, h));
        assert.equal(third.status, 429);
        assert.equal((await call(recoverRoute, post('/complaints/recover', { email: 'a@example.com' }, { 'x-forwarded-for': '203.0.113.5' }))).status, 202);
      } finally { delete process.env.COMPLAINT_RECOVER_LIMIT; }
    });

    it('validates the typed address', () => {
      assert.equal(validateRecoveryEmail({ email: '  Ana@Example.COM ' }), 'ana@example.com');
      for (const body of [{}, { email: '' }, { email: 'x' }, { email: 5 }, { email: `${'a'.repeat(250)}@x.co` }]) assert.throws(() => validateRecoveryEmail(body));
    });
  });

  describe('the emails (DEF-10 E)', () => {
    it('received, acknowledged and resolved are queued and sent once each; the reply is never in an email', async () => {
      process.env.PUBLIC_SITE_URL = 'https://ccms.example.test';
      const transport = fakeTransport();
      const made = await file({ email: 'ana@example.com', name: 'Ana' }, { transport });
      assert.equal(made.email_sent, true);
      const id = (await row(made.reference)).complaint_id;
      await acknowledgeComplaint(writer, head, id, { transport });
      await resolveComplaint(writer, head, id, { reply: 'SECRET REPLY TEXT: we refunded you.' }, { transport });
      assert.equal(transport.calls.length, 3);
      assert.deepEqual(transport.calls.map((c) => c.to), ['ana@example.com', 'ana@example.com', 'ana@example.com']);
      const [received, acknowledged, resolved] = transport.calls;
      assert.ok(received.text.includes(made.reference));
      assert.match(acknowledged.subject, /was acknowledged/);
      assert.match(acknowledged.text, /December 14, 2026/);
      assert.match(resolved.subject, /was resolved/);
      assert.ok(resolved.text.includes(`https://ccms.example.test/complaint/status#ref=${made.reference}`));
      for (const mail of transport.calls) assert.ok(!mail.text.includes('SECRET REPLY') && !mail.text.includes('refunded') && !mail.text.includes('Ana'), mail.subject);
      assert.deepEqual((await emails()).map((e) => [e.kind, e.status]), [['ACKNOWLEDGED', 'SENT'], ['RECEIVED', 'SENT'], ['RESOLVED', 'SENT']]);
      assert.deepEqual(transport.calls.map((c) => c.idempotencyKey), [emailKey(id, 'RECEIVED'), emailKey(id, 'ACKNOWLEDGED'), emailKey(id, 'RESOLVED')]);
    });

    it('a mail outage still lets a complaint be filed, acknowledged and resolved; the job later sends each email once with the same key', async () => {
      quiet();
      try {
        const down = fakeTransport(['retry', 'retry', 'retry']);
        const made = await file({ email: 'ana@example.com' }, { transport: down });
        assert.equal(made.email_sent, false);
        const id = (await row(made.reference)).complaint_id;
        assert.equal((await acknowledgeComplaint(writer, head, id, { transport: down })).status, 'ACKNOWLEDGED');
        assert.equal((await resolveComplaint(writer, head, id, { reply: 'Done.' }, { transport: down })).status, 'RESOLVED');
        assert.ok((await emails()).every((e) => e.status === 'PENDING' && e.attempts === 1));
        const firstKeys = down.calls.map((c) => c.idempotencyKey);

        const back = fakeTransport();
        const run = await runComplaintEmailJob(writer, { transport: back, now: new Date(Date.now() + 3_600_000) });
        assert.equal(run.sent, 3);
        assert.deepEqual(back.calls.map((c) => c.idempotencyKey).sort(), [...firstKeys].sort()); // the same key as the failed attempts
        const again = await runComplaintEmailJob(writer, { transport: back, now: new Date(Date.now() + 7_200_000) });
        assert.equal(again.due, 0);
        assert.equal(back.calls.length, 3); // one email each, not two
        assert.ok((await emails()).every((e) => e.status === 'SENT'));
      } finally { loud(); }
    });

    it('a refused message (final) is FAILED, never retried, and the Office Head and Super Admin are told; nobody else', async () => {
      quiet();
      try {
        const refuse = fakeTransport(['refuse']);
        const made = await file({ email: 'ana@example.com' }, { transport: refuse });
        const id = (await row(made.reference)).complaint_id;
        assert.equal((await emails())[0].status, 'FAILED');
        assert.equal((await emails())[0].last_error, 'HTTP_422');
        await runComplaintEmailJob(writer, { transport: fakeTransport(), now: new Date(Date.now() + 3_600_000) });
        assert.equal((await emails())[0].status, 'FAILED');
        for (const viewer of [admin, head]) {
          const one = await getComplaint(writer, viewer, id);
          assert.equal(one.email_delivery.could_not_email, true);
          assert.equal(one.email_delivery.received, 'FAILED');
          assert.equal((await listComplaints(writer, viewer, new URLSearchParams())).items[0].email_delivery.could_not_email, true);
        }
        const dto = complaintDto(await row(made.reference), staff);
        assert.ok(!('email_delivery' in dto) && !('complainant_email' in dto));
        assert.ok(!('email_delivery' in complaintDto(await row(made.reference), exec)));
      } finally { loud(); }
    });

    it('five failed attempts end in FAILED', async () => {
      quiet();
      try {
        const slow = fakeTransport(Array.from({ length: 6 }, () => 'retry'));
        const made = await file({ email: 'ana@example.com' }, { transport: slow });
        assert.ok(made.reference);
        let at = Date.now();
        for (let i = 0; i < 6; i += 1) { at += 3_600_000; await runComplaintEmailJob(writer, { transport: slow, now: new Date(at) }); }
        const [only] = await emails();
        assert.equal(only.status, 'FAILED');
        assert.equal(only.attempts, 5);
      } finally { loud(); }
    });

    it('no address: nothing is sent and the result is stored as NO_ADDRESS', async () => {
      const transport = fakeTransport();
      const made = await file({}, { transport });
      assert.equal(made.email_sent, null);
      const id = (await row(made.reference)).complaint_id;
      await acknowledgeComplaint(writer, head, id, { transport });
      const resolved = await resolveComplaint(writer, head, id, { reply: 'Done.' }, { transport });
      assert.equal(transport.calls.length, 0);
      assert.deepEqual((await emails()).map((e) => e.status), ['NO_ADDRESS', 'NO_ADDRESS', 'NO_ADDRESS']);
      assert.equal(resolved.email_delivery.no_address, true);
      assert.equal(resolved.email_delivery.could_not_email, false);
    });

    it('an unconfigured mailer keeps the rows PENDING and counts no attempt', async () => {
      const off = { configured: false, idempotent: true, async send() { throw new Error('never'); } };
      const made = await file({ email: 'ana@example.com' }, { transport: off });
      assert.equal(made.email_sent, false);
      const [only] = await emails();
      assert.equal(only.status, 'PENDING');
      assert.equal(only.attempts, 0);
    });

    it('an old 6-character reference gets no reply promise in the resolved email', () => {
      const legacy = composeEmail('RESOLVED', { reference: 'CMP-20261113-ABCDEF' }, { PUBLIC_SITE_URL: 'https://x.test' });
      assert.ok(!/reply is not written|office.s reply/i.test(legacy.text));
      const fresh = composeEmail('RESOLVED', { reference: 'CMP-20261207-ABCD-EFGH-JKMN-PQRS' }, {});
      assert.match(fresh.text, /reply is not written in this email/);
    });
  });

  describe('credentials in logs (DEF-10 F)', () => {
    it('no reference or address reaches a log or an error message on the complaint paths', async () => {
      quiet();
      let made;
      try {
        const bad = fakeTransport(['refuse', 'retry', 'refuse']);
        made = await file({ email: 'leaky@example.com' }, { transport: bad });
        const id = (await row(made.reference)).complaint_id;
        await acknowledgeComplaint(writer, head, id, { transport: bad });
        await resolveComplaint(writer, head, id, { reply: 'Done.' }, { transport: bad });
        await lookup(made.reference);
        await lookup('CMP-20261207-ZZZZ-ZZZZ-ZZZZ-ZZZZ');
        await recoverReferences(writer, 'leaky@example.com', { transport: fakeTransport(['refuse']) });
        await runComplaintEmailJob(writer, { transport: fakeTransport(['retry']), now: new Date(Date.now() + 3_600_000) });
        const err = await lookup('CMP-20261207-ZZZZ-ZZZZ-ZZZZ-ZZZZ');
        assert.ok(!JSON.stringify(err.body).includes('ZZZZ'));
      } finally { loud(); }
      assert.ok(logs.length > 0, 'the failures were logged, so the check below is real');
      noReferenceInLogs(made.reference, 'leaky@example.com', 'CMP-2026');
    });
  });
});

describe('limits (DEF-14)', () => {
  it('the complaint limits are the shared constants the screens read', async () => {
    const { TEXT_LIMITS } = await import('ccms-shared');
    const { LIMITS } = await import('../src/modules/complaints/complaints.js');
    const { REPLY_MAX } = await import('../src/modules/complaints/handling.js');
    assert.equal(LIMITS.description, TEXT_LIMITS.complaintDescription);
    assert.equal(REPLY_MAX, TEXT_LIMITS.complaintReply);
    assert.equal(LIMITS.email, TEXT_LIMITS.complaintEmail);
  });
});
