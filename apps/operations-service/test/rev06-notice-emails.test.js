import { strict as assert } from 'node:assert';
import { after, before, beforeEach, describe, it } from 'node:test';
import { ROLES, allNoticeEmailsOn } from 'ccms-shared';
import { smtpServer } from './fake-smtp.js';
import { readLateRisk } from '../src/modules/analytics/late-risk.js';
import { runNoticeEmails } from '../src/jobs/notice-emails.js';
import { createIdentityClient } from '../src/modules/transaction/identity-client.js';
import { notificationsFromRisk } from '../src/modules/notifications/notifications.js';
import { NoticeEmails1797552000000 } from '../migrations/1797552000000-NoticeEmails.js';
import { OFFICE_A, OFFICE_B, USERS, insertTransaction, resetData, setupTestEnv } from './helpers.js';

let testEnv, db, people, items, messages, options;
const person = (account_id, role, office_id = OFFICE_A) => ({
  account_id, role, office_id, email: `${account_id}@example.test`, email_enabled: allNoticeEmailsOn(),
});
const run = (overrides = {}) => runNoticeEmails({ ...options, ...overrides });
const later = (minutes) => new Date(options.now.getTime() + minutes * 60000);
const rows = () => db.query('SELECT * FROM notice_emails ORDER BY notice_key');
async function open(started_by, fields = {}) {
  const row = await insertTransaction(db, { ...(started_by && { started_by }), client_email: 'citizen@example.test' });
  const item = { ...row, level: 'LOW', working_minutes_left: 10, share_used: 0.8, ...fields };
  items.push(item);
  return item;
}

before(async () => { testEnv = await setupTestEnv(); db = testEnv.ds; });
after(async () => testEnv?.teardown());
beforeEach(async () => {
  await resetData(db);
  await db.query('TRUNCATE notice_conditions, notice_emails');
  people = [person(USERS.headA, ROLES.OFFICE_HEAD)];
  items = [];
  messages = [];
  options = {
    env: { PUBLIC_BASE_URL: 'https://app.example.test/', NOTICE_EMAIL_PHASE: 'phase1' },
    db, now: new Date(), readRisk: async () => ({ items }),
    identity: { notificationRecipients: async ({ accountId }) => people.filter((p) => !accountId || p.account_id === accountId) },
    transport: { configured: true, provider: 'resend', send: async (message) => messages.push(message) },
  };
});

describe('REV-06 Operations notice delivery', () => {
  it('suppresses existing launch conditions until they clear, without silencing a new threshold', async () => {
    const tx = await open(USERS.staffA);
    await db.query('INSERT INTO notice_conditions (office_id, condition_key, occurrence) VALUES ($1,$2,0)',
      [OFFICE_A, `deadline:${tx.transaction_id}`]);
    assert.equal((await run()).sent, 0);
    assert.equal((await run()).sent, 0);
    tx.working_minutes_left = 0;
    assert.equal((await run()).sent, 1);
    tx.working_minutes_left = 5;
    assert.equal((await run()).sent, 1);
    assert.ok((await rows()).some((r) => r.notice_key === `deadline:${tx.transaction_id}:1`));
  });

  it('routes all four real risk categories to a local SMTP mailbox, once only', async () => {
    const smtp = await smtpServer();
    try {
      for (let i = 0; i < 6; i++) await open();
      const timing = { baseUrl: 'http://core.test/api', key: 'test', fetcher: async (_, init) =>
        Response.json({ items: JSON.parse(init.body).items.map((request, i) => ({
          at: request.end, limit: 100, used: i === 0 ? 100 : 80, workingDays: [], onHold: false,
        })) }) };
      const settings = {
        env: { ...options.env, NOTICE_EMAIL_PHASE: 'all', SMTP_HOST: '127.0.0.1', SMTP_PORT: smtp.port,
          EMAIL_FROM: 'sender@example.test', NOTICE_EMAIL_PROVIDER: 'smtp' },
        transport: undefined,
        readRisk: (manager, id, user, args) => readLateRisk(manager, id, user, { ...args, timing }),
      };
      // One overdue, five at 80% (also high under the fallback rule), and one office summary.
      const first = await run(settings);
      assert.equal(first.sent, 12, JSON.stringify(first));
      assert.equal((await run(settings)).sent, 0);
      const delivered = smtp.log.filter((line) => line.startsWith('DATA:'));
      assert.equal(delivered.length, 12);
      assert.equal(new Set(delivered.map((mail) => mail.match(/Subject: ([^\r]+)/)[1])).size, 4);
      for (const mail of delivered) {
        assert.ok(mail.includes(`To: ${people[0].email}\r\n`));
        const text = Buffer.from(mail.split('\r\n\r\n')[1], 'base64').toString();
        assert.match(text, /https:\/\/app\.example\.test\/(transactions\/|late-risk)/);
        assert.doesNotMatch(text, /citizen@example/);
      }
    } finally { await smtp.close(); }
  });

  it('rehearses the migration down and up on empty local tables and refuses a destructive revert', async () => {
    const migration = new NoticeEmails1797552000000();
    const runner = db.createQueryRunner();
    try {
      await migration.down(runner);
      await migration.up(runner);
      await open(USERS.staffA);
      assert.equal((await run()).sent, 1);
      await assert.rejects(migration.down(runner));
      assert.equal((await rows()).length, 1);
    } finally { await runner.release(); }
  });

  it('phase 1 matches the bell, keeps private fields out and separates the 80% and overdue occurrences', async () => {
    const tx = await open(USERS.staffA, { level: 'HIGH', client_name: 'Private Citizen', client_contact: '09991234567' });
    assert.equal((await run()).sent, 1);
    assert.equal((await rows())[0].notice_type, 'TIME_80');
    assert.equal(messages[0].text.split('\n')[0], notificationsFromRisk([tx])[0].text);
    assert.ok(messages[0].text.includes(`https://app.example.test/transactions/${tx.transaction_id}`));
    assert.ok(messages[0].text.includes(tx.tracking_no));
    assert.doesNotMatch(JSON.stringify(messages), /Private Citizen|09991234567|citizen@example/);
    tx.share_used = 0.91;
    assert.equal((await run()).sent, 0);
    tx.working_minutes_left = 0;
    assert.equal((await run()).sent, 1);
    assert.equal((await run()).sent, 0);
    assert.deepEqual((await rows()).map((r) => r.notice_type), ['TIME_80', 'OVERDUE']);
    tx.working_minutes_left = 20;
    await run();
    assert.ok((await rows()).some((r) => r.notice_key === `deadline:${tx.transaction_id}:2`));
    assert.equal(messages.length, 3);
  });

  it('phase 2 sends high risk and the office summary only to eligible bell recipients, once', async () => {
    options.env.NOTICE_EMAIL_PHASE = 'all';
    people.push(person(USERS.staffA, ROLES.OFFICE_STAFF), person(USERS.staffA2, ROLES.OFFICE_STAFF),
      person(USERS.adminId, ROLES.SUPER_ADMIN, null), person(USERS.execId, ROLES.EXECUTIVE),
      person(USERS.headB, ROLES.OFFICE_HEAD, OFFICE_B), { ...person(USERS.staffB, ROLES.OFFICE_HEAD), active: false });
    for (let i = 0; i < 5; i++) await open(i === 0 ? USERS.staffA : undefined, { level: 'HIGH', share_used: 0.5 });
    await Promise.all([run(), run()]);
    await run();
    assert.equal(messages.length, 13);
    assert.equal(new Set(messages.map((m) => m.idempotencyKey)).size, 13);
    assert.equal(messages.filter((m) => m.to === people[1].email).length, 1);
    const summaries = messages.filter((m) => m.text.includes('https://app.example.test/late-risk'));
    assert.deepEqual(summaries.map((m) => m.to).sort(), [people[0].email, people[3].email].sort());
    assert.ok(messages.every((m) => [people[0], people[1], people[3]].some((p) => p.email === m.to)));
    items[0].level = 'LOW';
    await run();
    items[0].level = 'HIGH';
    await run();
    assert.equal((await rows()).filter((r) => r.notice_key === `many_high_risk:${OFFICE_A}:2`).length, 2);
  });

  it('does not send to a disabled preference or missing address, including after a second scan', async () => {
    await open(USERS.staffA);
    people[0].email_enabled.TIME_80 = false;
    people.push({ ...person(USERS.staffA, ROLES.OFFICE_STAFF), email: null });
    await run();
    people[0].email_enabled.TIME_80 = true;
    await run();
    assert.deepEqual((await rows()).map((r) => r.status).sort(), ['NO_EMAIL', 'SKIPPED_OFF']);
    assert.equal(messages.length, 0);
  });

  it('retries stable content and keys after a transient failure, with no early retry', async () => {
    const tx = await open(USERS.staffA);
    const attempts = [];
    options.transport.send = async (mail) => {
      attempts.push(mail);
      if (attempts.length === 1) throw new Error('private provider details');
    };
    assert.equal((await run()).pending, 1);
    tx.share_used = 0.93;
    await run({ now: later(10) });
    assert.equal(attempts.length, 1);
    assert.equal((await run({ now: later(16) })).sent, 1);
    assert.deepEqual(attempts[0], attempts[1]);
    assert.equal((await rows())[0].attempts, 2);
    assert.doesNotMatch(JSON.stringify(await rows()), /private provider|example.test@|@example.test/);
  });

  it('never retries uncertain SMTP acceptance and stops Resend retries outside its safe window', async () => {
    await open(USERS.staffA);
    options.transport.provider = 'smtp';
    options.transport.send = async () => { throw Object.assign(new Error(), { deliveryUncertain: true }); };
    assert.equal((await run()).failed, 1);
    await run({ now: later(16) });
    assert.equal((await rows())[0].last_error_code, 'SMTP_UNCERTAIN');
    assert.equal((await rows())[0].attempts, 1);
    options.transport.provider = 'resend';
    options.transport.send = async () => { throw new Error(); };
    items[0].working_minutes_left = 0;
    await run();
    await run({ now: later(24 * 60) });
    assert.equal((await rows())[1].last_error_code, 'DEDUPE_WINDOW_EXPIRED');
  });

  it('rechecks Identity on retry and stops on opt-out, account disappearance or loss of access', async () => {
    await open(USERS.staffA);
    people.push(person(USERS.staffA, ROLES.OFFICE_STAFF), person(USERS.adminId, ROLES.SUPER_ADMIN, null));
    await run({ transport: { ...options.transport, send: async () => { throw new Error(); } } });
    people[0].email_enabled.TIME_80 = false;
    people[1].office_id = OFFICE_B;
    people.pop();
    await run({ now: later(16) });
    assert.equal(messages.length, 0);
    assert.deepEqual((await rows()).map((r) => r.status).sort(), ['FAILED', 'FAILED', 'SKIPPED_OFF']);
  });

  it('skips stale scores, isolates outages, and suppresses a queued warning once the condition clears', async () => {
    const tx = await open(USERS.staffA);
    await run({ limit: 0 });
    assert.equal((await run({ readRisk: async () => ({ items: [], stale: true }) })).skipped, 1);
    assert.equal((await run({ identity: { notificationRecipients: async () => { throw new Error(); } } })).errors, 1);
    tx.share_used = 0.2;
    await run();
    assert.equal((await rows())[0].last_error_code, 'CLEARED');
    assert.equal(messages.length, 0);
  });

  it('uses only the internal service-key route and refuses mismatched account responses', async () => {
    const requests = [];
    const client = createIdentityClient({ baseUrl: 'https://identity.test/api', serviceKey: 'test-only',
      fetchImpl: async (url, init) => { requests.push({ url, init }); return Response.json({ items: people }); } });
    await client.notificationRecipients({ officeId: OFFICE_A });
    await assert.rejects(client.notificationRecipients({ accountId: USERS.staffA }));
    assert.equal(requests[0].url, `https://identity.test/api/internal/notification-recipients?office_id=${OFFICE_A}&include_super_admin=true`);
    assert.equal(requests[1].url, `https://identity.test/api/internal/notification-recipients?account_id=${USERS.staffA}`);
    assert.equal(requests[0].init.headers['x-service-key'], 'test-only');
    assert.equal(requests[0].init.cache, 'no-store');
    assert.equal(requests[0].init.redirect, 'error');
  });
});
