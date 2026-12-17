import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ROLE_LIST, ROLES } from 'ccms-shared/roles';
import { SERVICE_LIST_PAGE_SIZE, TRANSACTIONS_API, getServiceDetail, getServiceStandard, listOpenTransactions, listStartableServices, postTransaction } from '../../src/lib/api/transactions.js';
import { appNavForRole } from '../../src/lib/auth/permissions.js';
import { EMPTY_PAST, withBackdate } from '../../src/lib/ui/backdate.js';
import {
  CLIENT_TYPES,
  EMAIL_CHOICES,
  EMPTY_START_FORM,
  MESSAGES,
  NO_DOCUMENTS_KEY,
  allConfirmed,
  buildStartBody,
  conflictTransaction,
  filterServices,
  formatStandardDuration,
  requirementItems,
  serviceOptionLabel,
  standardLoadResult,
  startErrorResult,
  startErrors,
  statusLabel,
  addedMessage,
} from '../../src/lib/ui/start-transaction.js';

// Mocked answers shaped like the real contract (Operations start.js, Core standards.js and documents.js).
const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const apiError = (status, code, message = 'x', details = null) => Object.assign(new Error(message), { name: 'ApiError', status, code, details });
const SERVICE = '11111111-1111-4111-8111-111111111111';
const COUNTER = '22222222-2222-4222-8222-222222222222';
const STANDARD = { standard_id: 's1', duration_days: 1, duration_hours: 2, duration_minutes: 30, service_code: 'CAMP-ADMIN-CLR-001', service_name: 'Issuance of Clearance', office_id: 'o1', office_code: 'CAMP-ADMIN', classification: 'SIMPLE' };
const DOCS = [
  { document_id: 'd1', document_name: 'Valid ID', is_mandatory: true, notes: null },
  { document_id: 'd2', document_name: 'Request letter', is_mandatory: true, notes: 'Signed' },
  { document_id: 'd3', document_name: 'Optional photo', is_mandatory: false, notes: null },
];
// DEF-12: the helper answers "no email" so that unrelated checks start from a complete form; the email tests set it themselves.
const form = (over = {}) => ({ ...EMPTY_START_FORM, service_id: SERVICE, client_type: 'STUDENT', client_email_choice: EMAIL_CHOICES.NONE, ...over });
const hasEmail = (email, over = {}) => form({ client_email_choice: EMAIL_CHOICES.HAS, client_email: email, ...over });
const itemsOf = requirementItems(DOCS);
const allChecked = { d1: true, d2: true };

describe('who can start a transaction', () => {
  it('Start Transaction is no longer a menu item for any role: it is the Add Transaction button on the Transactions page', () => {
    for (const role of ROLE_LIST) {
      assert.ok(!appNavForRole(role).some((i) => i.href === '/transactions/new' || i.label === 'Start Transaction'), role);
    }
    const list = read('src/app/transactions/page.js');
    assert.ok(list.includes('<AddTransactionButton'));
    assert.ok(!list.includes('href="/transactions/new"'), 'the button opens the modal; it does not navigate');
  });

  it('the page shows the form to Office Head and Office Staff only (REV-03: Super Admin is sent back to the list), and the existing menus are unchanged', () => {
    const newPage = read('src/app/transactions/new/page.js');
    assert.match(newPage, /allowedRoles=\{\[ROLES\.SUPER_ADMIN, \.\.\.TRANSACTION_OPERATOR_ROLES\]\}/);
    assert.match(newPage, /TRANSACTION_OPERATOR_ROLES\.includes\(user\.role\) \? <StartTransactionForm user=\{user\} \/> : <BackToList \/>/);
    assert.match(newPage, /router\.replace\(`\/transactions\?notice=\$\{ADD_NOT_ALLOWED_NOTICE\}`\)/);
    for (const role of ROLE_LIST) {
      const nav = appNavForRole(role);
      assert.equal(nav[0].href, '/', role);
      assert.ok(nav.some((i) => i.href === '/services'), role);
      assert.equal(nav.some((i) => i.href === '/settings'), false, role); // Settings: header icon on Transactions; the menu item is in the account dropdown, not the sidebar
    }
    assert.equal(appNavForRole(ROLES.SUPER_ADMIN).some((i) => i.href === '/logs'), true);
    assert.equal(appNavForRole(ROLES.OFFICE_STAFF).some((i) => i.href === '/logs'), false);
  });
});

describe('loading the services of the office (MOCKED fetcher)', () => {
  it('Office Head and Staff ask for the list without a status filter (the service already limits it to their active office services)', async () => {
    const urls = [];
    const items = await listStartableServices({}, async (url) => (urls.push(url), { items: [{ service_id: 'a', is_active: true }], total: 1 }));
    assert.deepEqual(urls, [`/api/catalogue/services?page=1&page_size=${SERVICE_LIST_PAGE_SIZE}`]);
    assert.equal(items.length, 1);
  });

  it('Super Admin asks for active services only, and every page is read', async () => {
    const urls = [];
    const page = (n) => ({ items: Array.from({ length: n === 3 ? 20 : 100 }, (_, i) => ({ service_id: `s${n}-${i}`, is_active: true })), total: 220 });
    const items = await listStartableServices({ isSuperAdmin: true }, async (url) => (urls.push(url), page(Number(/page=(\d+)/.exec(url)[1]))));
    assert.deepEqual(urls, ['/api/catalogue/services?status=active&page=1&page_size=100', '/api/catalogue/services?status=active&page=2&page_size=100', '/api/catalogue/services?status=active&page=3&page_size=100']);
    assert.equal(items.length, 220);
  });

  it('an inactive service is never offered, even if one slips into the answer', async () => {
    const items = await listStartableServices({}, async () => ({ items: [{ service_id: 'a', is_active: true }, { service_id: 'b', is_active: false }], total: 2 }));
    assert.deepEqual(items.map((s) => s.service_id), ['a']);
  });

  it('filters by name, code or office and keeps the order; options read "Service - Office"', () => {
    const services = [
      { service_id: '1', service_name: 'Issuance of Clearance', service_code: 'CAMP-ADMIN-CLR-001', office_code: 'CAMP-ADMIN', office_name: 'Campus Administration' },
      { service_id: '2', service_name: 'Counseling Service', service_code: 'CAMP-OSAS-CNS-002', office_code: 'CAMP-OSAS' },
    ];
    assert.deepEqual(filterServices(services, 'clear').map((s) => s.service_id), ['1']);
    assert.deepEqual(filterServices(services, 'osas').map((s) => s.service_id), ['2']);
    assert.deepEqual(filterServices(services, 'cns-002').map((s) => s.service_id), ['2']);
    assert.deepEqual(filterServices(services, '  ').map((s) => s.service_id), ['1', '2']);
    assert.equal(serviceOptionLabel(services[0]), 'Issuance of Clearance - Campus Administration');
    assert.equal(serviceOptionLabel({ service_name: 'Counseling Service', service_code: 'X' }), 'Counseling Service');
    assert.deepEqual(filterServices(services, 'campus admin').map((s) => s.service_id), ['1']);
  });
});

describe('the standard snapshot (MOCKED)', () => {
  it('asks Core for the standard in force today without an asOf date: the browser never works the date out', async () => {
    const urls = [];
    await getServiceStandard(SERVICE, async (url) => (urls.push(url), STANDARD));
    assert.deepEqual(urls, [`/api/catalogue/services/${SERVICE}/standard`]);
    const code = read('src/lib/api/transactions.js').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.doesNotMatch(code, /asOf|new Date|toISOString/);
  });

  it('shows the three parts of the standard as given, without calculating anything', () => {
    assert.equal(formatStandardDuration(STANDARD), '1 day 2 hours 30 minutes');
    assert.equal(formatStandardDuration({ duration_days: 3, duration_hours: 0, duration_minutes: 0 }), '3 days');
    assert.equal(formatStandardDuration({ duration_days: 0, duration_hours: 1, duration_minutes: 1 }), '1 hour 1 minute');
    assert.equal(formatStandardDuration({ duration_days: 0, duration_hours: 0, duration_minutes: 45 }), '45 minutes');
    assert.equal(formatStandardDuration({ duration_days: 0, duration_hours: 0, duration_minutes: 0 }), 'No duration set');
    assert.equal(formatStandardDuration(null), '');
  });

  it('a service with no standard in force blocks the start and says why', () => {
    const result = standardLoadResult(apiError(404, 'STANDARD_NOT_FOUND', 'No standard is in force for this service on 2026-10-23'));
    assert.equal(result.kind, 'none');
    assert.match(result.message, /No standard is in force for this service today/);
  });

  it('an inactive or missing service, a 403 and an unavailable catalogue each block with a clear message', () => {
    assert.equal(standardLoadResult(apiError(409, 'SERVICE_INACTIVE')).kind, 'inactive');
    assert.equal(standardLoadResult(apiError(404, 'SERVICE_NOT_FOUND')).kind, 'notfound');
    assert.deepEqual(standardLoadResult(apiError(403, 'FORBIDDEN', 'Insufficient role at x.js')), { kind: 'forbidden', message: MESSAGES.forbidden });
    for (const status of [502, 503, 504, 500]) {
      const r = standardLoadResult(apiError(status, 'X', 'pg: boom at core.js:9'));
      assert.equal(r.kind, 'unavailable');
      assert.doesNotMatch(r.message, /pg|boom|core\.js/);
    }
    assert.equal(standardLoadResult(apiError(undefined, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.')).message, 'Cannot reach the server. Check your connection and try again.');
  });
});

describe('the required-documents checklist', () => {
  it('has one checkbox for each mandatory document and none for optional ones', () => {
    assert.deepEqual(itemsOf.map((i) => i.id), ['d1', 'd2']);
    assert.deepEqual(itemsOf.map((i) => i.label), ['Valid ID', 'Request letter']);
    assert.equal(itemsOf[1].notes, 'Signed');
  });

  it('starts with nothing checked, and needs every item checked', () => {
    assert.equal(allConfirmed(itemsOf, {}), false);
    assert.equal(allConfirmed(itemsOf, { d1: true }), false);
    assert.equal(allConfirmed(itemsOf, { d1: true, d2: false }), false);
    assert.equal(allConfirmed(itemsOf, allChecked), true);
    assert.equal(allConfirmed(itemsOf, { d1: 'yes', d2: 1 }), false, 'only a real true counts');
    assert.equal(allConfirmed([], {}), false, 'an empty checklist never counts as confirmed');
  });

  it('a service with no mandatory document still needs one explicit confirmation (the server requires requirements_confirmed)', () => {
    const none = requirementItems([{ document_id: 'd3', document_name: 'Optional photo', is_mandatory: false }]);
    assert.deepEqual(none.map((i) => i.id), [NO_DOCUMENTS_KEY]);
    assert.equal(allConfirmed(none, {}), false);
    assert.equal(allConfirmed(none, { [NO_DOCUMENTS_KEY]: true }), true);
    assert.deepEqual(requirementItems([]).map((i) => i.id), [NO_DOCUMENTS_KEY]);
    assert.deepEqual(requirementItems(undefined).map((i) => i.id), [NO_DOCUMENTS_KEY]);
  });

  it('is rebuilt from the new service\'s documents, so a checked item cannot carry over', () => {
    const other = requirementItems([{ document_id: 'x9', document_name: 'Other form', is_mandatory: true }]);
    assert.equal(allConfirmed(other, allChecked), false);
    const page = (read('src/app/transactions/new/page.js') + read('src/components/transactions/StartTransactionForm.js'));
    assert.match(page, /function chooseService\(serviceId\) \{[\s\S]*?setChecks\(\{\}\);/);
  });

  it('gets its documents from the service detail (Core), where each document says is_mandatory', async () => {
    const urls = [];
    const detail = await getServiceDetail(SERVICE, async (url) => (urls.push(url), { service: {}, standards: [], documents: DOCS }));
    assert.deepEqual(urls, [`/api/catalogue/services/${SERVICE}`]);
    assert.equal(detail.documents.length, 3);
  });
});

describe('the client fields and early validation', () => {
  const ready = { standard: STANDARD, items: itemsOf, checks: allChecked, countersEnabled: false };

  it('a complete form has no errors; the reference is optional', () => {
    assert.deepEqual(startErrors({ form: form(), ...ready }), {});
    assert.deepEqual(startErrors({ form: hasEmail('a@b.co', { client_reference: 'REF-1' }), ...ready }), {});
  });

  it('the client type is required and must be one the service supports', () => {
    assert.deepEqual(CLIENT_TYPES.map((t) => t.value), ['STUDENT', 'ALUMNI', 'EMPLOYEE', 'EXTERNAL']);
    assert.equal(startErrors({ form: form({ client_type: '' }), ...ready }).client_type, MESSAGES.clientType);
    assert.equal(startErrors({ form: form({ client_type: 'student' }), ...ready }).client_type, MESSAGES.clientType);
    assert.equal(startErrors({ form: form({ client_type: 'CITIZEN' }), ...ready }).client_type, MESSAGES.clientType);
  });

  it('DEF-12: the email choice is required and starts unanswered; a valid email alone does not answer it', () => {
    assert.equal(EMPTY_START_FORM.client_email_choice, null);
    assert.equal(startErrors({ form: form({ client_email_choice: null }), ...ready }).client_email_choice, MESSAGES.emailChoice);
    assert.equal(startErrors({ form: form({ client_email_choice: null, client_email: 'a@b.co' }), ...ready }).client_email_choice, MESSAGES.emailChoice);
    assert.equal(startErrors({ form: form({ client_email_choice: 'yes' }), ...ready }).client_email_choice, MESSAGES.emailChoice);
    assert.equal(MESSAGES.emailChoice, 'Choose whether the client has an email address');
  });

  it('DEF-12: "has an email" needs a valid address of at most 254 characters', () => {
    for (const bad of ['nope', 'a@b', '@b.co', 'a b@c.co', 'a@@b.co']) assert.equal(startErrors({ form: hasEmail(bad), ...ready }).client_email, MESSAGES.email, bad);
    assert.equal(startErrors({ form: hasEmail(''), ...ready }).client_email, MESSAGES.emailMissing);
    assert.equal(startErrors({ form: hasEmail('   '), ...ready }).client_email, MESSAGES.emailMissing);
    assert.equal(startErrors({ form: hasEmail(`${'a'.repeat(250)}@b.co`), ...ready }).client_email, MESSAGES.emailLong);
    assert.equal(startErrors({ form: hasEmail(`${'a'.repeat(249)}@b.co`), ...ready }).client_email, undefined, '254 exactly is allowed');
  });

  it('DEF-12: "has an email" may be left empty only for a current registry record (the server takes its address)', () => {
    const match = { choice: 'match', record: { student_number: '2020-00001-QC-0', is_expired: false }, reason: '', note: '' };
    assert.equal(startErrors({ form: hasEmail(''), ...ready, registry: match }).client_email, undefined);
    assert.equal(startErrors({ form: hasEmail(''), ...ready, registry: { ...match, record: { ...match.record, is_expired: true } } }).client_email, MESSAGES.emailMissing);
    assert.equal(startErrors({ form: hasEmail(''), ...ready, registry: { ...match, choice: 'not_found', record: null } }).client_email, MESSAGES.emailMissing);
  });

  it('DEF-12: "no email" ignores any address and needs nothing else', () => {
    assert.deepEqual(startErrors({ form: form({ client_email: 'not an email' }), ...ready }), {});
  });

  it('a long client reference is refused', () => {
    assert.equal(startErrors({ form: form({ client_reference: 'x'.repeat(100) }), ...ready }).client_reference, undefined);
    assert.equal(startErrors({ form: form({ client_reference: 'x'.repeat(101) }), ...ready }).client_reference, MESSAGES.reference);
  });

  it('missing documents, no service and no loaded standard are each reported', () => {
    assert.equal(startErrors({ form: form(), ...ready, checks: { d1: true } }).requirements, MESSAGES.requirements);
    assert.equal(startErrors({ form: form({ service_id: '' }), ...ready }).service, MESSAGES.service);
    assert.equal(startErrors({ form: form(), ...ready, standard: null }).standard, MESSAGES.standardMissing);
  });

  it('when counters are enabled a counter must be chosen, and never a default one', () => {
    assert.equal(startErrors({ form: form(), ...ready, countersEnabled: true }).counter, MESSAGES.counter);
    assert.equal(startErrors({ form: form({ counter_id: COUNTER }), ...ready, countersEnabled: true }).counter, undefined);
    assert.equal(EMPTY_START_FORM.counter_id, '');
    assert.equal(startErrors({ form: form(), ...ready, countersEnabled: false }).counter, undefined);
  });
});

describe('the request that is sent (MOCKED fetcher; the body matches Operations parseStartInput)', () => {
  it('has exactly the accepted fields, trimmed, with requirements_confirmed true', () => {
    assert.deepEqual(
      buildStartBody({ form: hasEmail(' a@b.co ', { client_reference: '  REF-7 ' }), countersEnabled: false }),
      { service_id: SERVICE, client_type: 'STUDENT', requirements_confirmed: true, client_reference: 'REF-7', client_has_no_email: false, client_email: 'a@b.co' },
    );
  });

  it('leaves out an empty reference, and the counter when counters are off', () => {
    assert.deepEqual(buildStartBody({ form: form({ client_reference: '  ', counter_id: COUNTER }), countersEnabled: false }), { service_id: SERVICE, client_type: 'STUDENT', requirements_confirmed: true, client_has_no_email: true });
  });

  it('DEF-12: client_has_no_email is a real boolean, and false is never dropped', () => {
    const withEmail = buildStartBody({ form: hasEmail('a@b.co'), countersEnabled: false });
    assert.equal(withEmail.client_has_no_email, false);
    assert.ok(Object.hasOwn(withEmail, 'client_has_no_email'));
    assert.equal(JSON.parse(JSON.stringify(withEmail)).client_has_no_email, false, 'survives JSON serialization as false');
    assert.equal(buildStartBody({ form: form(), countersEnabled: false }).client_has_no_email, true);
  });

  it('DEF-12: "no email" never sends an address, even a stale hidden one', () => {
    const body = buildStartBody({ form: form({ client_email: 'previous@client.co' }), countersEnabled: false });
    assert.equal(Object.hasOwn(body, 'client_email'), false);
    assert.equal(body.client_has_no_email, true);
  });

  it('DEF-12: "has an email" with an empty address (registry case) sends false and no address', () => {
    assert.deepEqual(buildStartBody({ form: hasEmail(''), countersEnabled: false }), { service_id: SERVICE, client_type: 'STUDENT', requirements_confirmed: true, client_has_no_email: false });
  });

  it('DEF-12: the choice survives the past-transaction body and the outside-hours retry body', () => {
    const body = buildStartBody({ form: hasEmail('a@b.co'), countersEnabled: false });
    const pastBody = withBackdate(body, { ...EMPTY_PAST, enabled: true, started_at: '2026-10-20T09:00', reason: 'Paper log' });
    assert.equal(pastBody.client_has_no_email, false);
    assert.equal(pastBody.client_email, 'a@b.co');
    const ended = withBackdate(buildStartBody({ form: form(), countersEnabled: false }), { ...EMPTY_PAST, enabled: true, manual_end: true, started_at: '2026-10-20T09:00', ended_at: '2026-10-20T09:30', reason: 'Paper log' });
    assert.equal(ended.client_has_no_email, true);
    assert.equal({ ...pastBody, confirmOutsideHours: true }.client_has_no_email, false);
  });

  it('adds the chosen counter when counters are enabled', () => {
    assert.equal(buildStartBody({ form: form({ counter_id: COUNTER }), countersEnabled: true }).counter_id, COUNTER);
  });

  it('never carries a tracking number, status, standard or audit data: the server sets those', () => {
    const body = buildStartBody({ form: hasEmail('a@b.co', { client_reference: 'R', counter_id: COUNTER }), countersEnabled: true });
    assert.deepEqual(Object.keys(body).sort(), ['client_email', 'client_has_no_email', 'client_reference', 'client_type', 'counter_id', 'requirements_confirmed', 'service_id']);
    const page = (read('src/app/transactions/new/page.js') + read('src/components/transactions/StartTransactionForm.js')) + read('src/lib/ui/start-transaction.js') + read('src/lib/api/transactions.js');
    assert.doesNotMatch(page.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n'), /tracking_no\s*[:=]|audit|recordAudit|padStart/i);
  });

  it('POSTs to /api/operations/transactions and returns what the server answered', async () => {
    const calls = [];
    const answer = { transaction_id: 't1', tracking_no: 'CAMP-ADMIN-20261023-0001', status: 'IN_PROGRESS' };
    const out = await postTransaction({ service_id: SERVICE }, async (url, init) => (calls.push([url, init]), answer));
    assert.match(calls[0][1].headers['Idempotency-Key'], /^[0-9a-f-]{36}$/i);
    const options = { ...calls[0][1] }; delete options.headers;
    assert.deepEqual([calls[0][0], options], [TRANSACTIONS_API, { method: 'POST', body: { service_id: SERVICE } }]);
    assert.equal(TRANSACTIONS_API, '/api/operations/transactions');
    assert.equal(out, answer, 'the tracking number shown is the server\'s, untouched');
  });

  it('the success view prints the tracking number and status from the response, not a value of its own', () => {
    const page = (read('src/app/transactions/new/page.js') + read('src/components/transactions/StartTransactionForm.js'));
    assert.match(page, /\{result\.tracking_no\}/);
    assert.match(page, /statusLabel\(result\.status\)/);
    assert.equal(statusLabel('IN_PROGRESS'), 'In progress');
    assert.equal(statusLabel('ON_HOLD'), 'On hold');
  });
});

describe('what a refused start says', () => {
  it('maps the server\'s 400 details onto the fields', () => {
    const r = startErrorResult(apiError(400, 'VALIDATION_ERROR', 'Please correct the highlighted fields', { client_type: 'Client type is required', client_email: 'Enter a valid email address', requirements_confirmed: 'Confirm that all required documents are present before starting', counter_id: 'Choose your counter', service_id: 'Choose a service' }));
    assert.equal(r.kind, 'validation');
    assert.deepEqual(r.fieldErrors, { client_type: 'Client type is required', client_email: 'Enter a valid email address', requirements: 'Confirm that all required documents are present before starting', counter: 'Choose your counter', service: 'Choose a service' });
    assert.equal(r.message, null);
  });

  it('DEF-12: the server\'s email-choice errors land on the choice and on the address', () => {
    const missing = startErrorResult(apiError(400, 'VALIDATION_ERROR', 'x', { client_has_no_email: 'Choose whether the client has an email address' }));
    assert.deepEqual(missing.fieldErrors, { client_email_choice: 'Choose whether the client has an email address' });
    const contradict = startErrorResult(apiError(400, 'VALIDATION_ERROR', 'x', { client_has_no_email: 'Remove the email address, or choose “Client has an email address”' }));
    assert.equal(contradict.fieldErrors.client_email_choice, 'Remove the email address, or choose “Client has an email address”');
    assert.deepEqual(startErrorResult(apiError(400, 'VALIDATION_ERROR', 'x', { client_email: 'Enter the client’s email address' })).fieldErrors, { client_email: 'Enter the client’s email address' });
  });

  it('DEF-12: the form has the required radio group, focuses it on error, and keeps the choice in the dirty check', () => {
    const src = read('src/components/transactions/StartTransactionForm.js');
    assert.match(src, /Client has an email address/);
    assert.match(src, /Client has no email address/);
    assert.match(src, /Give the client a printed acknowledgement slip\./);
    assert.match(src, /client_email_choice: 'start-email-has'/);
    assert.match(src, /'client_email_choice', 'client_email'/);
    assert.match(src, /form\.client_email_choice \|\|/);
    assert.doesNotMatch(src, /Client email \(optional\)/);
  });

  it('names a duplicate open transaction and a busy counter', () => {
    assert.deepEqual(startErrorResult(apiError(409, 'OPEN_TRANSACTION_EXISTS')), { kind: 'open', fieldErrors: {}, message: 'You already have an open transaction. Complete or hand it over first.' });
    assert.deepEqual(startErrorResult(apiError(409, 'COUNTER_BUSY')), { kind: 'counter_busy', fieldErrors: {}, message: 'This counter already has an open transaction.' });
  });

  it('explains an inactive service and a service with no standard in force', () => {
    assert.equal(startErrorResult(apiError(409, 'SERVICE_INACTIVE')).kind, 'inactive');
    assert.match(startErrorResult(apiError(409, 'STANDARD_NOT_IN_FORCE')).message, /No standard is in force/);
    assert.equal(startErrorResult(apiError(404, 'SERVICE_NOT_FOUND')).kind, 'notfound');
  });

  it('a catalogue timeout (after the server\'s own retry) is one clear message, with no retry loop of our own', () => {
    for (const status of [502, 503, 504]) assert.deepEqual(startErrorResult(apiError(status, 'CATALOGUE_UNAVAILABLE', 'Cannot reach the service catalogue right now. Try again, or record the transaction later as a backdated entry.')), { kind: 'unavailable', fieldErrors: {}, message: MESSAGES.catalogueDown });
    assert.doesNotMatch((read('src/app/transactions/new/page.js') + read('src/components/transactions/StartTransactionForm.js')), /setTimeout|setInterval|retry\(/);
  });

  it('401, 403, network and server errors are safe and never show server detail', () => {
    assert.equal(startErrorResult(apiError(401, 'UNAUTHORIZED')).kind, 'auth');
    const forbidden = startErrorResult(apiError(403, 'FORBIDDEN', 'Insufficient role at /srv/a.js:1'));
    assert.deepEqual([forbidden.kind, forbidden.message], ['forbidden', MESSAGES.forbidden]);
    assert.equal(startErrorResult(apiError(undefined, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.')).kind, 'network');
    for (const status of [500, 501]) {
      const r = startErrorResult(apiError(status, 'INTERNAL_ERROR', 'TypeError at pg.js:9'));
      assert.deepEqual([r.kind, r.message], ['server', MESSAGES.serverError]);
    }
  });

  it('after a conflict it can name the open transaction: the person\'s own, or the one on that counter', async () => {
    const open = [
      { tracking_no: 'CAMP-ADMIN-20261023-0002', status: 'IN_PROGRESS', started_by: 'other' },
      { tracking_no: 'CAMP-ADMIN-20261023-0001', status: 'ON_HOLD', started_by: 'me' },
    ];
    assert.equal(conflictTransaction('open', open, 'me').tracking_no, 'CAMP-ADMIN-20261023-0001');
    assert.equal(conflictTransaction('open', open, 'nobody'), null);
    assert.equal(conflictTransaction('counter_busy', open, 'me').tracking_no, 'CAMP-ADMIN-20261023-0002');
    assert.equal(conflictTransaction('counter_busy', [], 'me'), null);
    const urls = [];
    const found = await listOpenTransactions({ counterId: COUNTER }, async (url) => (urls.push(url), { items: [] }));
    assert.deepEqual(urls, [`/api/operations/transactions?status=IN_PROGRESS&counter_id=${COUNTER}&page_size=50`, `/api/operations/transactions?status=ON_HOLD&counter_id=${COUNTER}&page_size=50`]);
    assert.deepEqual(found, []);
  });
});

describe('the screen\'s own guards (source checks, not a browser)', () => {
  const page = (read('src/app/transactions/new/page.js') + read('src/components/transactions/StartTransactionForm.js'));

  it('blocks a second submission while one is running, and the button says so', () => {
    assert.match(page, /const submittingRef = useRef\(false\)/);
    assert.match(page, /if \(submittingRef\.current \|\| locked \|\| outsideDraft\) return;/);
    assert.match(page, /submittingRef\.current = true;/);
    // the button is the shared SubmitButton: busy while sending (spinner and "Creating…"), disabled while not ready
    assert.ok(page.includes('busy={submitting}'));
    assert.ok(page.includes('disabled={!ready || !settings.loaded}'));
    // DEF-03: one verb. "Add transaction"; both past modes say "Record past transaction".
    assert.ok(page.includes("label={past.enabled ? 'Record past transaction' : 'Add transaction'}"));
    assert.ok(page.includes('busyLabel="Adding…"'));
  });

  it('the Start button stays disabled until the service, its standard and every document confirmation are in place', () => {
    assert.match(page, /const standardOk = past\.enabled \? pastStandard\.state === 'ready' \|\| pastStandard\.state === 'idle' : standard\.state === 'ready';/);
    assert.match(page, /const ready = Boolean\(form\.service_id\) && standardOk && documentsReady && allConfirmed\(items, checks\) && !locked;/);
  });

  it('ignores the answer for a service that is no longer chosen', () => {
    assert.match(page, /const latestService = useRef\(0\)/);
    assert.match(page, /if \(!current\(\)\) return;/);
  });

  it('shows the counter picker only when counters are enabled, loaded from the service, with no default', () => {
    assert.match(page, /\{countersEnabled \? \(\s*<Section flat=\{embedded\} title="Counter"/);
    assert.ok(page.includes('<RecordOption key={counter.counter_id} record={counter}'), 'an inactive counter is listed, gray and disabled, never hidden');
    assert.match(page, /listCounters\(officeId\)/);
  });

  it('does not mutate anything but the one POST, and never touches audit', () => {
    const code = page.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.equal([...code.matchAll(/postTransaction\(/g)].length, 1);
    assert.doesNotMatch(code, /\bPUT\b|\bPATCH\b|\bDELETE\b|apiFetch\(/);
  });
});

describe('Add Transaction opens in a modal on the Transactions page (source checks, not a browser)', () => {
  const list = read('src/app/transactions/page.js');
  const form = read('src/components/transactions/StartTransactionForm.js');
  const page = read('src/app/transactions/new/page.js');
  it('the button opens the modal and no longer navigates', () => {
    assert.ok(list.includes('<button type="button" onClick={onClick}'));
    assert.ok(list.includes('setAddOpen(true)'));
    assert.ok(!list.includes('href="/transactions/new"'));
  });
  it('the modal has the width of the other CCMS form modals (max-w-2xl), an X, is full screen on mobile and shows the one shared form', () => {
    assert.ok(list.includes('title="Add transaction"'));
    for (const flag of ['widthClass="max-w-2xl"', 'showClose', 'fullScreenOnMobile', 'onCancel={addGuard.requestClose}']) assert.ok(list.includes(flag), flag);
    assert.ok(read('src/app/services/page.js').includes('widthClass="max-w-2xl"'), 'same width as Add Service');
    assert.ok(list.includes('<StartTransactionForm key="add" user={user} embedded'));
    assert.ok(page.includes('<StartTransactionForm user={user} />'), 'the separate page uses the same component');
  });
  it('closing with entered data asks first, and cannot happen while the request is sending', () => {
    assert.ok(list.includes('onClose={addBusy ? undefined : addGuard.requestClose}'));
    assert.ok(list.includes('const addGuard = useDiscardGuard(addDirty, () => { setAddOpen(false); setAddDirty(false); });'));
    assert.ok(list.includes('<DiscardChangesDialog open={addGuard.askDiscard} onConfirm={addGuard.confirmDiscard} onCancel={addGuard.cancelDiscard} />'));
  });
  it('on success the modal closes, a success message with the tracking number shows, and the list is read again from page 1 with the same filters', () => {
    assert.ok(form.includes('if (embedded && onCreated) onCreated(transaction);'));
    assert.ok(list.includes('run(applied, 1, pageSize);'));
    assert.ok(form.includes('...addedMessage(transaction)'));
    assert.ok(!list.includes('setCreated'), 'one success message, from the form');
  });
  it('DEF-03: the success message says the time count started, with the tracking number, and offers the slip', () => {
    assert.deepEqual(addedMessage({ tracking_no: 'T-1' }), { title: 'Transaction added', message: 'Transaction added. The time count has started. Tracking number: T-1.' });
    assert.deepEqual(addedMessage({ tracking_no: 'T-2', is_backdated: true, ended_at: '2026-12-01T02:00:00Z' }), { title: 'Past transaction recorded', message: 'Past transaction recorded. Tracking number: T-2.' });
    assert.equal(addedMessage({ tracking_no: 'T-3', is_backdated: true, ended_at: null }).message, 'Past transaction recorded. The time count has started. Tracking number: T-3.');
    assert.ok(form.includes("actionLabel: 'Print acknowledgement slip'"));
    assert.ok(form.includes('/acknowledgement`)'));
    const all = form + list + read('src/app/transactions/new/page.js') + read('src/components/transactions/TransactionDetail.js');
    assert.doesNotMatch(all, /Start transaction|Start Transaction|Start past transaction|Start a transaction|Start anyway/, 'no "Start" label is left');
  });
  it('a failed submit goes through the form\'s own error path, so the modal stays open with the values', () => {
    assert.ok(form.includes('setFieldErrors(fields);'));
    assert.ok(!/onCreated\([^)]*\)[\s\S]{0,40}catch/.test(form));
  });
  it('reports "dirty" and "sending" to the modal', () => {
    assert.ok(form.includes('onDirtyChange?.(dirty)'));
    assert.ok(form.includes('onBusyChange?.(submitting)'));
  });
});

import { filterOptions } from '../../src/lib/ui/searchable-select.js';

describe('the service picker (searchable dropdown)', () => {
  const options = [
    { value: '1', label: 'Application for Replacement of Lost Identification Card', secondary: 'Campus Student Affairs and Services Office', search: 'Application for Replacement of Lost Identification Card PUP-OSAS-ID-002 Campus Student Affairs and Services Office PUP-OSAS' },
    { value: '2', label: 'Circulation Services', secondary: 'Campus Administrative Office', search: 'Circulation Services PUP-ADMIN-CIR-001 Campus Administrative Office PUP-ADMIN' },
  ];
  it('matches the service name, the service code or the office, in any letter case', () => {
    assert.deepEqual(filterOptions(options, 'lost identification').map((o) => o.value), ['1']);
    assert.deepEqual(filterOptions(options, 'pup-admin-cir').map((o) => o.value), ['2']);
    assert.deepEqual(filterOptions(options, 'STUDENT AFFAIRS').map((o) => o.value), ['1']);
  });
  it('an empty or blank search keeps every option in order; nothing matching gives none', () => {
    assert.deepEqual(filterOptions(options, '  ').map((o) => o.value), ['1', '2']);
    assert.deepEqual(filterOptions(options, 'zzz'), []);
    assert.deepEqual(filterOptions(options, undefined).length, 2);
  });
  it('without a search text it falls back to the label and the secondary line', () => {
    assert.deepEqual(filterOptions([{ value: 'a', label: 'Alpha', secondary: 'Beta Office' }], 'beta').map((o) => o.value), ['a']);
  });
  it('the form uses it with the name, the office underneath, and a list drawn by the page (not a native select)', () => {
    const form = read('src/components/transactions/StartTransactionForm.js');
    assert.ok(form.includes('<SearchableSelect'));
    assert.ok(form.includes('onChange={chooseService}'));
    assert.ok(!form.includes('<select\n              id="start-service"'));
    const widget = read('src/components/forms/SearchableSelect.js');
    for (const token of ['role="combobox"', 'role="listbox"', 'role="option"', 'event.stopPropagation()', "'Escape'", 'break-words', 'getBoundingClientRect', 'fixed z-[70]']) assert.ok(widget.includes(token), token);
  });
});

describe('the Add Transaction modal layout (source checks, not a browser)', () => {
  const list = read('src/app/transactions/page.js');
  const form = read('src/components/transactions/StartTransactionForm.js');
  const modal = read('src/components/modals/Modal.js');
  it('the form lays out its own scrolling area and a separate footer, so the footer can never cover a field', () => {
    assert.ok(list.includes('flushBody'));
    assert.ok(form.includes("embedded ? 'flex min-h-0 flex-1 flex-col' : 'space-y-4'"));
    assert.ok(form.includes('min-h-0 flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-6 pb-6 pt-5'));
    assert.ok(form.includes('flex shrink-0 flex-wrap items-center justify-end'));
    assert.ok(form.includes('border-t border-slate-200 bg-white'));
    assert.ok(!form.includes('sticky bottom-0'), 'no overlay bar inside the scrolling area');
  });
  it('the modal panel is a column: fixed header, flexible body, fixed footer, at most 90% of the screen', () => {
    assert.ok(modal.includes('flex-col overflow-hidden'));
    assert.ok(modal.includes("flushBody ? 'flex min-h-0 flex-1 flex-col'"));
    assert.ok(modal.includes('sm:max-h-[90vh]'));
  });
  it('the footer is Cancel (secondary) then the primary action, aligned right like the other modals', () => {
    assert.ok(form.includes('justify-end'));
    assert.ok(form.includes('className="btn-secondary order-2" onClick={onCancel}'));
    assert.ok(form.includes("className={`btn-primary${embedded ? ' order-3' : ''}`}"));
    assert.equal([...form.matchAll(/<SubmitButton/g)].length, 1);
  });
});

describe('Standard and Required documents only appear once a service is chosen (source checks, not a browser)', () => {
  const form = read('src/components/transactions/StartTransactionForm.js');
  const guarded = (heading) => {
    const at = form.indexOf(heading);
    const open = form.lastIndexOf('{form.service_id ? (', at);
    const close = form.indexOf(') : null}', at);
    return open > 0 && open < at && close > at && !form.slice(open, at).includes('</Section>');
  };
  it('both sections sit inside a "service chosen" condition', () => {
    assert.ok(guarded('id="standard-heading"'));
    assert.ok(guarded('id="documents-heading"'));
  });
  it('the "choose a service to see..." placeholders are gone', () => {
    assert.ok(!form.includes('Choose a service to see its standard'));
    assert.ok(!form.includes('Choose a service to see its required documents'));
  });
  it('choosing, changing or clearing a service resets the dependent data at once, and a late answer for an older choice is ignored', () => {
    assert.ok(form.includes("setStandard({ state: 'loading', data: null, kind: null, message: null });"));
    assert.ok(form.includes("setDocuments({ state: 'loading', items: [], message: null });"));
    assert.ok(form.includes('const request = ++latestService.current;'));
    assert.ok(form.includes('if (!current()) return;'));
    assert.ok(form.includes('latestService.current += 1;'));
    assert.ok(form.includes("setStandard({ state: 'idle', data: null, kind: null, message: null });"));
  });
  it('the modal form uses flat sections (no card borders) and the page keeps its cards', () => {
    assert.ok(form.includes("flat ? 'border-b border-slate-200 pb-5 last:border-b-0 last:pb-0' : 'card p-5'"));
    assert.ok(form.includes('<Section flat={embedded} title="Service"'));
  });
});

describe('the Client fields layout (source checks, not a browser)', () => {
  const form = read('src/components/transactions/StartTransactionForm.js');
  const section = form.slice(form.indexOf('id="client-heading"'), form.indexOf('</Section>', form.indexOf('id="client-heading"')));
  it('the three fields are stacked in one column of the same, limited width (not stretched across the whole modal)', () => {
    assert.ok(section.includes('<div className="grid max-w-md gap-4">'));
    assert.ok(!section.includes('col-span') && !section.includes('grid-cols'));
    const at = (id) => section.indexOf(`htmlFor="${id}"`);
    assert.ok(at('start-client-type') < at('start-email') && at('start-email') < at('start-reference'));
  });
  it('keeps the reference label and hint, the required mark on type, and the shared select arrow', () => {
    assert.ok(section.includes('Client reference (optional)'));
    assert.ok(section.includes('Student number or ID'));
    assert.ok(section.includes('Client type<RequiredMark />'));
    assert.ok(section.includes('className="input select-chevron"'));
  });
});

describe('the searchable dropdown can open a list wider than a narrow field (source checks, not a browser)', () => {
  const widget = read('src/components/forms/SearchableSelect.js');
  const placement = read('src/lib/ui/dropdown-placement.js');
  it('has an optional minimum list width that is still kept inside the screen', () => {
    assert.ok(widget.includes('listMinWidth = 0'));
    assert.ok(widget.includes('dropdownPlacement({'));
    assert.ok(placement.includes('Math.min(Math.max(Number(rect.width) || 0, listMinWidth), availableWidth)'));
    assert.ok(placement.includes('Math.max(boundaryLeft, Math.min(Number(rect.left) || 0, boundaryRight - width))'));
  });
});

describe('the clear (X) button of the searchable dropdown is optional (source checks, not a browser)', () => {
  const widget = read('src/components/forms/SearchableSelect.js');
  it('shows only when clearable, so the Transactions filter has none and the Add Transaction picker keeps its own', () => {
    assert.ok(widget.includes('clearable = true'));
    assert.ok(widget.includes('{clearable && selected && !disabled ? ('));
    assert.ok(widget.includes("clearable ? 'pr-16' : 'pr-9'"));
    assert.ok(!read('src/components/transactions/StartTransactionForm.js').includes('clearable={false}'));
  });
});

describe('Late entry wording (source checks, not a browser)', () => {
  const form = read('src/components/transactions/StartTransactionForm.js');
  it('uses the agreed heading, checkbox description and note, and the old wording is gone', () => {
    assert.ok(form.includes('title="Late entry" id="past-heading"'));
    assert.ok(form.includes('This was already done. I am recording it now.'));
    assert.ok(form.includes('Enter the real start and end time. A reason is required, and this transaction will be marked as a late entry in the records. Times are Philippine time. The service standard that was in effect on the start date is used automatically.'));
    assert.ok(!form.includes('title="Record past transaction"'));
    assert.ok(!form.includes('already happened. I am entering its time after the fact'));
    assert.ok(!form.includes('All times are Manila time (Asia/Manila). The standard in force'));
  });
  it('the checkbox is the same one: same id, same toggle', () => {
    assert.ok(form.includes('id="start-past"') && form.includes('checked={past.enabled}') && form.includes('onChange={(e) => togglePast(e.target.checked)}'));
  });
  it('places Late entry below Client and uses Close in the modal footer', () => {
    assert.ok(form.indexOf('id="client-heading"') < form.indexOf('id="past-heading"'), 'Late entry sits below Client');
    assert.match(form, /className="btn-secondary order-2" onClick=\{onCancel\}[^>]*>\s*Close\s*<\/button>/);
  });
});

describe('the registry reason note (source checks, not a browser)', () => {
  const picker = readFileSync(fileURLToPath(new URL('../../src/components/transactions/RegistryPicker.js', import.meta.url)), 'utf8');
  it('shows a red required mark on Note when the reason is Other, and "(optional)" otherwise', () => {
    assert.ok(picker.includes("value.reason === 'OTHER' ? <>Note<RequiredMark /></> : 'Note (optional)'"));
    assert.ok(picker.includes("aria-required={value.reason === 'OTHER' ? true : undefined}"));
  });
});
