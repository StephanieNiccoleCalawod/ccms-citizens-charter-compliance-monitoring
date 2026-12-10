import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { TEXT_LIMITS } from 'ccms-shared/text-limits';
import { ComplaintApiError, fileComplaint, getComplaintStatus, listPublicOffices, recoverReferences } from '../../src/lib/api/complaints.js';
import { CATEGORIES, EMAIL_FAILED, EMPTY_FORM, LIMITS, NO_EMAIL_CAUTION, NO_EMAIL_WARNING, OTHERS_GUIDANCE, REFERENCE_PLACEHOLDER, describeFailure, formErrors, normalizeReference, privacyNoticeUrl, referenceError, referenceFromHash, referenceNotice, remaining, statusLabel, statusLink } from '../../src/lib/ui/complaints.js';
import { buildReferenceSheetHtml } from '../../src/lib/ui/complaint-reference-print.js';

const read = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');
const okForm = { ...EMPTY_FORM, office_id: 'o1', category: 'OTHER', description: 'Something happened.' };
const reply = (status, body, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body });

describe('complaint form rules', () => {
  it('needs office and category; the description only for the category Other (AC1)', () => {
    assert.deepEqual(Object.keys(formErrors(EMPTY_FORM)).sort(), ['category', 'office_id']);
    assert.deepEqual(Object.keys(formErrors({ ...okForm, description: '' })), ['description']);
    assert.deepEqual(formErrors({ ...okForm, category: 'DELAYED_SERVICE', description: '' }), {});
    assert.deepEqual(formErrors(okForm), {});
  });
  it('limits the description to 2000, and checks an optional email only when given', () => {
    assert.ok(formErrors({ ...okForm, description: 'x'.repeat(2001) }).description);
    assert.equal(remaining({ description: 'x'.repeat(10) }), 1990);
    assert.ok(formErrors({ ...okForm, email: 'nope' }).email);
    assert.deepEqual(formErrors({ ...okForm, email: 'a@b.co', name: 'Ana', tracking_no: 'T-1' }), {});
  });
  it('the categories match the service’s list exactly (AC5)', () => {
    const source = readFileSync(new URL('../../../oversight-service/src/modules/complaints/complaints.js', import.meta.url), 'utf8');
    const fromService = [...source.matchAll(/\{ value: '([A-Z_]+)', label: '([^']+)' \}/g)].map((m) => m[1]);
    assert.deepEqual(CATEGORIES.map((c) => c.value), fromService);
    assert.ok(CATEGORIES.some((c) => c.value === 'OTHER'));
  });
  it('normalises a typed reference and explains failures', () => {
    assert.equal(normalizeReference(' cmp-20261113-ab cdef '), 'CMP-20261113-ABCDEF');
    // DEF-10 B: the 16-character format, typed in lower case, with spaces or without hyphens, comes out grouped.
    assert.equal(normalizeReference('cmp-20261207-abcd-efgh-jkmn-pqrs'), 'CMP-20261207-ABCD-EFGH-JKMN-PQRS');
    assert.equal(normalizeReference('CMP20261207ABCDEFGHJKMNPQRS'), 'CMP-20261207-ABCD-EFGH-JKMN-PQRS');
    assert.equal(normalizeReference(' cmp 20261207 abcd efgh jkmn pqrs '), 'CMP-20261207-ABCD-EFGH-JKMN-PQRS');
    assert.equal(normalizeReference('cmp20261113abcdef'), 'CMP-20261113-ABCDEF', 'legacy, hyphens put back');
    assert.equal(normalizeReference('not a ref'), 'NOTAREF', 'not a reference: cleaned, shape unchanged');
    assert.equal(REFERENCE_PLACEHOLDER, 'CMP-YYYYMMDD-XXXX-XXXX-XXXX-XXXX');
    assert.ok(referenceError('  '));
    assert.equal(referenceError('x'), '');
    assert.deepEqual(describeFailure({ status: 400, details: { office_id: 'Choose an active office.' } }).fields, { office_id: 'Choose an active office.' });
    assert.match(describeFailure({ status: 503 }).message, /try again later/);
    assert.match(describeFailure({ status: 429, message: 'Slow down' }).message, /Slow down/);
    assert.equal(statusLabel('RECEIVED'), 'Received');
    assert.equal(statusLabel('ACKNOWLEDGED'), 'Acknowledged');
    assert.equal(statusLabel('RESOLVED'), 'Resolved');
  });
  it('DEF-14: the limits are the shared server limits', () => {
    assert.deepEqual(LIMITS, { description: TEXT_LIMITS.complaintDescription, name: TEXT_LIMITS.complaintName, email: TEXT_LIMITS.complaintEmail, tracking: TEXT_LIMITS.complaintTrackingNo });
  });
  it('DEF-10 C: an email link carries the reference in the fragment, and the in-app link never uses a query', () => {
    assert.equal(referenceFromHash('#ref=CMP-20261207-ABCD-EFGH-JKMN-PQRS'), 'CMP-20261207-ABCD-EFGH-JKMN-PQRS');
    assert.equal(referenceFromHash('ref=CMP-1'), 'CMP-1');
    assert.equal(referenceFromHash(''), '');
    assert.equal(referenceFromHash('#other=1'), '');
    assert.equal(statusLink('CMP-20261207-ABCD-EFGH-JKMN-PQRS'), '/complaint/status#ref=CMP-20261207-ABCD-EFGH-JKMN-PQRS');
    assert.doesNotMatch(statusLink('CMP-1'), /\?/);
  });
  it('DEF-09: the reference box says the right thing for sent, no email and failed', () => {
    const sent = referenceNotice(true, ' ana@example.com ');
    assert.equal(sent.tone, 'calm');
    assert.match(sent.text, /We also sent this to ana@example\.com\./);
    assert.deepEqual(referenceNotice(null), { tone: 'warning', lead: 'Save this number now.', text: NO_EMAIL_WARNING });
    assert.deepEqual(referenceNotice(undefined).text, NO_EMAIL_WARNING);
    assert.deepEqual(referenceNotice(false), { tone: 'warning', lead: 'Keep this number.', text: EMAIL_FAILED });
    assert.equal(NO_EMAIL_WARNING, 'No email was given, so we cannot send you updates. Your reference number is the only way to check this complaint online. Save it now. It usually cannot be recovered.');
    assert.equal(EMAIL_FAILED, 'We could not send the email. Write this number down.');
  });
  it('DEF-09: the printed sheet escapes what it shows and carries only the reference', () => {
    const html = buildReferenceSheetHtml({ reference: 'CMP-20261207-ABCD-EFGH-JKMN-PQRS<script>', filedOn: '12/07/2026 9:00 AM', statusUrl: 'https://x.test/complaint/status' });
    assert.match(html, /CMP-20261207-ABCD-EFGH-JKMN-PQRS&lt;script&gt;/);
    assert.doesNotMatch(html, /<script>/);
    assert.doesNotMatch(html, /#ref=|\?ref=/, 'the sheet never prints a link that contains the reference');
  });
  it('shows a privacy link only when one is configured', () => {
    assert.equal(privacyNoticeUrl({}), '');
    assert.equal(privacyNoticeUrl({ NEXT_PUBLIC_PRIVACY_NOTICE_URL: 'javascript:alert(1)' }), '');
    assert.equal(privacyNoticeUrl({ NEXT_PUBLIC_PRIVACY_NOTICE_URL: 'https://pup.edu.ph/privacy' }), 'https://pup.edu.ph/privacy');
  });
});

describe('complaint API client', () => {
  it('posts to the logs route without a token and leaves empty optional fields out', async () => {
    let call;
    const out = await fileComplaint({ ...okForm, name: ' ', email: ' a@b.co ' }, async (url, init) => { call = { url, init }; return reply(201, { reference: 'CMP-20261113-ABCDEF', status: 'RECEIVED', email_sent: true }); });
    assert.equal(call.url, '/api/logs/complaints');
    assert.equal(call.init.method, 'POST');
    assert.ok(!('authorization' in call.init.headers));
    assert.deepEqual(JSON.parse(call.init.body), { office_id: 'o1', category: 'OTHER', description: 'Something happened.', email: 'a@b.co' });
    assert.equal(out.reference, 'CMP-20261113-ABCDEF');
  });
  it('keeps the field details of a 400 and explains a 429', async () => {
    await assert.rejects(fileComplaint(okForm, async () => reply(400, { error: { message: 'Fix', code: 'VALIDATION_ERROR', details: { email: 'bad' } } })), (e) => e instanceof ComplaintApiError && e.status === 400 && e.details.email === 'bad');
    await assert.rejects(fileComplaint(okForm, async () => reply(429, { error: { message: 'Too many' } }, { 'retry-after': '1800' })), (e) => e.status === 429 && /30 minutes/.test(e.message));
    await assert.rejects(fileComplaint(okForm, async () => { throw new Error('offline'); }), (e) => /Cannot reach/.test(e.message));
  });
  it('DEF-10 C: asks for a status by POST with the reference in the body, never in the URL, and reads a 404 and a 429', async () => {
    const ref = 'CMP-20261207-ABCD-EFGH-JKMN-PQRS';
    let call;
    const answer = { reference: ref, status: 'RESOLVED', filed_at: '2026-12-07T01:00:00.000Z', due_at: null, reply: 'Done.' };
    assert.deepEqual(await getComplaintStatus(ref, async (url, init) => { call = { url, init }; return reply(200, answer); }), answer);
    assert.equal(call.url, '/api/logs/complaints/status');
    assert.equal(call.init.method, 'POST');
    assert.deepEqual(JSON.parse(call.init.body), { reference: ref });
    assert.doesNotMatch(call.url, /CMP|ref=/);
    assert.ok(!('authorization' in call.init.headers));
    await assert.rejects(getComplaintStatus('CMP-X', async () => reply(404, { error: { code: 'COMPLAINT_NOT_FOUND', message: 'nf' } })), (e) => e.status === 404 && e.code === 'COMPLAINT_NOT_FOUND');
    await assert.rejects(getComplaintStatus(ref, async () => reply(429, { error: { message: 'Too many' } }, { 'retry-after': '900' })), (e) => e.status === 429);
  });
  it('DEF-10 D: recovery posts only the trimmed email and returns the server\'s same message', async () => {
    let call;
    const message = 'If any complaints were filed with this email, we have sent the reference numbers.';
    assert.deepEqual(await recoverReferences(' a@b.co ', async (url, init) => { call = { url, init }; return reply(202, { message }); }), { message });
    assert.equal(call.url, '/api/logs/complaints/recover');
    assert.equal(call.init.method, 'POST');
    assert.deepEqual(JSON.parse(call.init.body), { email: 'a@b.co' });
    await assert.rejects(recoverReferences('x', async () => reply(400, { error: { code: 'VALIDATION_ERROR', message: 'Enter a valid email.', details: { email: 'Enter a valid email.' } } })), (e) => e.status === 400 && e.details.email === 'Enter a valid email.');
    await assert.rejects(recoverReferences('a@b.co', async () => reply(429, { error: { message: 'Too many' } })), (e) => e.status === 429);
  });
  it('lists the public offices', async () => {
    assert.deepEqual(await listPublicOffices(async (p) => { assert.equal(p, '/api/catalogue/public/offices'); return { items: [{ office_id: 'o1' }] }; }), [{ office_id: 'o1' }]);
  });
});

describe('complaint pages', () => {
  it('are public: no app shell, no sign-in', () => {
    for (const p of ['components/complaints/ComplaintForm.js', 'components/complaints/ComplaintStatus.js', 'app/complaint/page.js', 'app/complaint/status/page.js']) {
      const text = read(p);
      assert.doesNotMatch(text, /AppShell|apiFetch|getAccessToken/, p);
    }
  });
  it('say "complaint" and never ask for an officer’s name (C-07)', () => {
    const text = read('components/complaints/ComplaintForm.js') + read('components/complaints/ComplaintStatus.js');
    assert.doesNotMatch(text, /\bofficers?\b/i);
    assert.match(text, /Submit complaint/);
  });
  it('the landing page links to the form, PublicHeader stays clean, and the complaint pages have a Back link', () => {
    assert.match(read('components/public/LandingHero.js'), /href="\/rate"/);
    assert.doesNotMatch(read('components/layout/PublicHeader.js'), /href="\/complaint"|href="\/queue\/take"/);
    assert.match(read('components/public/ServiceFeedback.js'), /<PageBack href="\/"[^>]*>Back to home<\/PageBack>/);
    assert.match(read('components/complaints/ComplaintStatus.js'), /<PageBack href="\/complaint"[^>]*>Back to complaint<\/PageBack>/);
  });
  it('DEF-10 A: the form cautions about a blank email and asks not to name other people', () => {
    const form = read('components/complaints/ComplaintForm.js');
    assert.match(form, /NO_EMAIL_CAUTION/);
    assert.match(form, /OTHERS_GUIDANCE/);
    assert.equal(NO_EMAIL_CAUTION, 'If you leave your email blank, we cannot send you updates. Your reference number will be the only way to check your complaint, and it usually cannot be recovered.');
    assert.equal(OTHERS_GUIDANCE, 'Do not include personal details of other people.');
    assert.match(form, /<ReferenceNotice /);
    const box = read('components/complaints/ReferenceNotice.js');
    assert.match(box, /role="status"/);
    assert.match(box, />Copy</);
    assert.match(box, />Print \/ Save</);
    assert.match(box, /'Copied'/);
  });
  it('DEF-10 C/D: the status page uses no query string, clears the fragment, and offers recovery', () => {
    const page = read('components/complaints/ComplaintStatus.js') + read('app/complaint/status/page.js');
    assert.doesNotMatch(page, /useSearchParams|status\?ref=|toQuery/);
    assert.match(page, /history\.replaceState/);
    assert.match(page, /REFERENCE_PLACEHOLDER/);
    assert.match(page, /Forgot your reference number\?/);
    assert.match(page, /href=\{RECOVER_PATH\}/);
    assert.doesNotMatch(page, /RecoveryForm|recoverReferences/, 'the recovery form is no longer on the status page');
  });
  it('DEF-10 D: the recovery page has the back link, mail icon, copy, one generic answer, and no duplicate sends', () => {
    const page = read('components/complaints/ComplaintRecover.js') + read('app/complaint/recover/page.js');
    const ui = read('lib/ui/complaints.js');
    assert.match(ui, /RECOVER_PATH = '\/complaint\/recover'/);
    assert.match(page, /href=\{STATUS_PATH\}[^>]*>Back to check status</);
    assert.match(page, /Recover your reference number/);
    assert.match(page, /We&apos;ll send your reference number to that email\./);
    assert.match(page, /placeholder="Enter your email address"/);
    assert.match(page, /btn-primary[^>]*>[\s\S]*'Send reference number'/);
    assert.match(page, /RECOVERY_NO_EMAIL/);
    assert.match(page, /\{RECOVERY_SENT\}/, 'the same sentence for every accepted request');
    assert.doesNotMatch(page, /answer\?\.message|state\.message\}<\/p>\s*\) : null\}\s*\{state\.kind === 'sent'/, 'the server text is not echoed');
    assert.match(page, /if \(busy\.current\) return;/, 'a second click while sending does nothing');
    assert.match(page, /status === 429/, 'the rate limit answer is kept');
    assert.match(page, /touched \? recoveryEmailError\(email\) : ''/, 'no error before the person interacts');
    assert.match(ui, /RECOVERY_SENT = 'If your email address is associated with a complaint, your reference number will be sent to your inbox\.'/);
    for (const p of ['components/complaints/ComplaintForm.js', 'components/complaints/ReferenceNotice.js', 'lib/api/complaints.js']) assert.doesNotMatch(read(p), /status\?ref=|toQuery\(\{ ref/, p);
    assert.doesNotMatch(read('lib/api/complaints.js') + page, /console\.(log|info|warn|error)/, 'DEF-10 F: the reference is never logged by the page');
  });
});
