// CC039 (Take a ticket, queue panel), CC040 (ticket picker, queue wait figures) and CC045 (receipts): the browser-side rules.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  PUBLIC_TICKET_API,
  cancelPublicTicket,
  cancelStaffQueueTicket,
  getActivePublicTickets,
  takeTicket,
  updatePublicTickets,
} from '../../src/lib/api/queue.js';
import {
  PRIORITY_OPTIONS,
  STAFF_CANCEL_OPTIONS,
  addSelectedService,
  buildSampleQueueBoard,
  buildStartTransactionHref,
  deriveOfficeCounterMeta,
  describeTakeFailure,
  groupServicesByOffice,
  queueNav,
  queueWaitFigure,
  queueWaitText,
  removeSelectedService,
  replaceSelectedService,
  resolveTicketServices,
  shortOfficeCode,
  shortOfficeName,
  skipCountdown,
  ticketPickerOptions,
  validateStaffQueueCancel,
} from '../../src/lib/ui/queue.js';
import { buildStartBody, EMPTY_START_FORM, startErrorResult } from '../../src/lib/ui/start-transaction.js';
import { officeReportTable } from 'ccms-shared/report-tables';
import { tilesFor } from '../../src/lib/ui/kpi-home.js';
import { appNavForRole } from '../../src/lib/auth/permissions.js';
import { canSeeReceipts, formatAmount, receiptFailure, receiptFormErrors } from '../../src/lib/ui/receipts.js';
import { fetchReceiptImage } from '../../src/lib/api/receipts.js';

const read = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');
const reply = (status, body, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body, blob: async () => body });

describe('CC039 Take a ticket', () => {
  it('sends only the chosen service and the optional priority group, to the public route - never an office', async () => {
    const sent = [];
    const fetchImpl = async (url, init) => { sent.push([url, JSON.parse(init.body)]); return reply(201, { ticket_no: 'REG-001' }); };
    assert.equal((await takeTicket({ service_id: 's1', priority_group: '' }, fetchImpl)).ticket_no, 'REG-001');
    await takeTicket({ service_id: 's1', priority_group: 'PWD' }, fetchImpl);
    assert.deepEqual(sent, [[PUBLIC_TICKET_API, { service_id: 's1' }], [PUBLIC_TICKET_API, { service_id: 's1', priority_group: 'PWD' }]]);
    assert.equal(PUBLIC_TICKET_API, '/api/operations/queue/public/tickets');
  });

  it('sends the device token as a header (never the body) and the QR office code in the body, only when given', async () => {
    const sent = [];
    const fetchImpl = async (url, init) => { sent.push([JSON.parse(init.body), init.headers]); return reply(201, { ticket_no: 'REG-001' }); };
    await takeTicket({ service_id: 's1' }, fetchImpl);
    assert.equal(sent[0][1]['x-queue-device-token'], undefined, 'no header without a token');
    await takeTicket({ service_id: 's1', qr_office_code: 'PUP-REG', device_token: 'abc123' }, fetchImpl);
    assert.deepEqual(sent[1][0], { service_id: 's1', qr_office_code: 'PUP-REG' });
    assert.equal(sent[1][1]['x-queue-device-token'], 'abc123');
  });

  it('handles 429 with the wait, field errors, a closed office, a duplicate device ticket, 503 and the network', async () => {
    const limited = await takeTicket({ service_id: 's1' }, async () => reply(429, { error: { code: 'RATE_LIMITED', message: 'Too many' } }, { 'retry-after': '120' })).catch((e) => e);
    assert.equal(limited.status, 429);
    assert.equal(limited.retryAfterSeconds, 120);
    assert.match(describeTakeFailure(limited).message, /about 2 minutes/);
    const invalid = await takeTicket({ service_id: 'x' }, async () => reply(400, { error: { message: 'fix', details: { service_id: 'Choose a service from the list.' } } })).catch((e) => e);
    assert.deepEqual(describeTakeFailure(invalid).fields, { service_id: 'Choose a service from the list.' });
    const mismatch = await takeTicket({ service_id: 's1', qr_office_code: 'PUP-ACAD' }, async () => reply(400, { error: { message: 'fix', details: { qr_office_code: 'This service is not offered at the scanned office. Please search again.' } } })).catch((e) => e);
    assert.deepEqual(describeTakeFailure(mismatch).fields, { qr_office_code: 'This service is not offered at the scanned office. Please search again.' });
    const closed = await takeTicket({ service_id: 's1' }, async () => reply(409, { error: { code: 'OFFICE_CLOSED', message: 'This office is closed right now.' } })).catch((e) => e);
    assert.deepEqual(describeTakeFailure(closed), { message: 'This office is closed right now.', fields: {} });
    const duplicate = await takeTicket({ service_id: 's1' }, async () => reply(409, { error: { code: 'DUPLICATE_DEVICE_TICKET', message: 'You already have ticket REG-001 active for this office.' } })).catch((e) => e);
    assert.deepEqual(describeTakeFailure(duplicate), { message: 'You already have ticket REG-001 active for this office.', fields: {} });
    const down = await takeTicket({ service_id: 's1' }, async () => reply(503, { error: { message: 'down' } })).catch((e) => e);
    assert.match(describeTakeFailure(down).message, /cannot be issued right now/);
    const offline = await takeTicket({ service_id: 's1' }, async () => { throw new Error('offline'); }).catch((e) => e);
    assert.match(offline.message, /Cannot reach/);
  });

  it('offers the three priority groups, asks for nothing personal, has no office picker, and has a Back link', () => {
    assert.deepEqual(PRIORITY_OPTIONS.map((o) => o.value), ['', 'SENIOR_CITIZEN', 'PWD', 'PREGNANT']);
    const page = read('components/queue/TakeTicketForm.js');
    assert.ok(!/name="(name|email|phone)"|type="email"|autoComplete="name"/.test(page));
    assert.doesNotMatch(page, /Choose an office/);
    assert.match(page, /<PageBack href="\/"[^>]*>Back to home<\/PageBack>/);
    // The homepage hero no longer links to /queue/take (its button became "Share service feedback"); visitors reach
    // the ticket page through each office's QR code (/queue/take?office=<code>).
    assert.doesNotMatch(read('components/public/LandingHero.js'), /href="\/queue\/take"/);
    assert.doesNotMatch(read('components/layout/PublicHeader.js'), /href="\/queue\/take"/);
  });

  it('supports multi-service add/remove/replace, duplicate prevention, automatic office grouping, and active-ticket updates', async () => {
    const s1 = { service_id: 's1', service_name: 'TOR', office_name: "Registrar's Office" };
    const s2 = { service_id: 's2', service_name: 'Diploma Copy', office_name: "Registrar's Office" };
    const s3 = { service_id: 's3', service_name: 'Good Moral', office_name: 'Student Affairs' };

    const added1 = addSelectedService([], s1);
    assert.equal(added1.duplicate, false);
    const dup = addSelectedService(added1.items, s1);
    assert.equal(dup.duplicate, true);
    assert.equal(dup.items.length, 1);

    const added2 = addSelectedService(added1.items, s2);
    const added3 = addSelectedService(added2.items, s3);
    const grouped = groupServicesByOffice(added3.items);
    assert.equal(grouped.totalServices, 3);
    assert.equal(grouped.totalOffices, 2);
    assert.equal(grouped.ticketsToCreate, 2);
    assert.deepEqual(grouped.groups.map((g) => [g.officeName, g.services.length]), [
      ["Registrar's Office", 2],
      ['Student Affairs', 1],
    ]);

    const replaced = replaceSelectedService(added3.items, 's2', { service_id: 's4', service_name: 'Certification', office_name: 'Student Affairs' });
    assert.equal(replaced.duplicate, false);
    const regrouped = groupServicesByOffice(replaced.items, [
      { ticket_no: 'REG-001', office_name: "Registrar's Office", editable: true },
      { ticket_no: 'OSAS-001', office_name: 'Student Affairs', editable: false },
    ]);
    assert.equal(regrouped.ticketsToUpdate, 1);
    assert.deepEqual(regrouped.groups.map((g) => g.action), ['UPDATE', 'LOCKED']);

    const afterRemove = removeSelectedService(replaced.items, 's1');
    assert.equal(groupServicesByOffice(afterRemove).totalOffices, 1, 'empty office group removed automatically');

    const sent = [];
    const fetchImpl = async (url, init) => {
      sent.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
      return reply(200, { visit_id: 'v1', tickets: [] });
    };
    await getActivePublicTickets({ device_token: 'tok-12345678' }, fetchImpl);
    await updatePublicTickets({ service_ids: ['s1', 's3'], visit_id: 'v1', device_token: 'tok-12345678' }, fetchImpl);
    assert.equal(sent[0].method, 'GET');
    assert.equal(sent[0].headers['x-queue-device-token'], 'tok-12345678');
    assert.equal(sent[1].method, 'PATCH');
    assert.deepEqual(sent[1].body, { service_ids: ['s1', 's3'], visit_id: 'v1' });

    const form = read('components/queue/TakeTicketForm.js');
    assert.match(form, /data-testid="selected-services-section"/);
    assert.match(form, /data-testid="add-another-service-btn"/);
    assert.match(form, /data-testid="ticket-summary-box"/);
    assert.match(form, /data-testid="ticket-locked-notice"/);
    assert.match(form, /ConfirmDialog/);
  });

  it('supports client cancellation UI, API helper, staff cancellation reason validation, and separate cancelled history tab', async () => {
    const sent = [];
    const fetchImpl = async (url, init) => {
      sent.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
      return reply(200, { cancelled_ticket: { ticket_no: 'PUP-OSAS-001', status: 'CANCELLED' }, visit_id: null, tickets: [] });
    };
    await cancelPublicTicket({ ticket_no: 'PUP-OSAS-001', visit_id: 'v1', device_token: 'tok-12345678' }, fetchImpl);
    assert.equal(sent[0].url, PUBLIC_TICKET_API);
    assert.equal(sent[0].method, 'DELETE');
    assert.equal(sent[0].headers['x-queue-device-token'], 'tok-12345678');
    assert.deepEqual(sent[0].body, { ticket_no: 'PUP-OSAS-001', visit_id: 'v1' });

    const staffCalls = [];
    await cancelStaffQueueTicket('t1', { reason_code: 'DUPLICATE_TICKET', version: 2 }, async (url, opts) => {
      staffCalls.push({ url, opts });
      return { ticket: { ticket_id: 't1', status: 'CANCELLED' } };
    });
    assert.equal(staffCalls[0].url, '/api/operations/queue/tickets/t1/cancel');
    assert.equal(staffCalls[0].opts.method, 'POST');
    assert.deepEqual(staffCalls[0].opts.body, { reason_code: 'DUPLICATE_TICKET', version: 2 });

    // Conflict code messages surfaced to client
    for (const code of ['TICKET_ALREADY_CALLED', 'TICKET_IN_PROGRESS', 'TICKET_ALREADY_SERVED', 'TICKET_ALREADY_CANCELLED']) {
      assert.equal(describeTakeFailure({ status: 409, code, message: 'Blocked' }).message, 'Blocked');
    }

    // Staff cancellation reason validation
    assert.equal(STAFF_CANCEL_OPTIONS.length, 5);
    assert.equal(validateStaffQueueCancel({ reasonCode: '', explanation: '' }).valid, false);
    assert.equal(validateStaffQueueCancel({ reasonCode: 'OTHER', explanation: '   ' }).valid, false);
    assert.equal(validateStaffQueueCancel({ reasonCode: 'OTHER', explanation: 'Wrong counter' }).valid, true);
    assert.equal(validateStaffQueueCancel({ reasonCode: 'ISSUED_BY_MISTAKE', explanation: '' }).valid, true);

    // Public TakeTicketForm places Cancel Ticket below Add, Remove, or Change Services and uses shared ConfirmDialog with Keep Ticket / Yes, Cancel Ticket
    const form = read('components/queue/TakeTicketForm.js');
    const editIdx = form.indexOf('data-testid="edit-waiting-ticket-btn"');
    const cancelIdx = form.indexOf('data-testid="cancel-waiting-ticket-btn"');
    assert.ok(editIdx > 0 && cancelIdx > editIdx, 'Cancel Ticket button placed below Add, Remove, or Change Services');
    assert.match(form, /Cancel Ticket/);
    assert.match(form, /cancelLabel="Keep Ticket"/);
    assert.match(form, /confirmLabel="Yes, Cancel Ticket"/);

    // ConfirmDialog enables X close without backdrop click dismissal
    const dialog = read('components/dialogs/ConfirmDialog.js');
    const modal = read('components/modals/Modal.js');
    assert.match(dialog, /showClose = true/);
    assert.match(dialog, /showClose=\{showClose\}/);
    assert.doesNotMatch(modal, /bg-slate-900\/50[^>]*onClick/);

    // Staff QueuePanel renders Cancel / Remove on waiting items, required reason modal, and separate Cancelled history tab
    const panel = read('components/queue/QueuePanel.js');
    assert.match(panel, /data-testid="queue-cancel-ticket-btn"/);
    assert.match(panel, /Cancel \/ Remove/);
    assert.match(panel, /data-testid="queue-cancel-reason-select"/);
    assert.match(panel, /data-testid="queue-cancel-explanation-input"/);
    assert.match(panel, /data-testid="queue-history-tab-activity"/);
    assert.match(panel, /data-testid="queue-history-tab-cancelled"/);
  });
});

describe('CC039 staff panel', () => {
  it('the Skip countdown follows the server time and enables at 3:00', () => {
    const ticket = { skippable_at: '2026-11-13T01:03:00.000Z' };
    assert.deepEqual(skipCountdown(ticket, Date.parse('2026-11-13T01:00:01.000Z')), { ready: false, text: 'Skip available in 2:59' });
    assert.deepEqual(skipCountdown(ticket, Date.parse('2026-11-13T01:03:00.000Z')), { ready: true, text: 'Skip is available now' });
    assert.equal(skipCountdown({ skippable_at: null }, 0), null);
  });

  it('the Queue menu item is available for read-only Executive monitoring', () => {
    assert.ok(queueNav('office_staff') && queueNav('office_head') && queueNav('super_admin'));
    assert.ok(queueNav('executive'));
    assert.ok(appNavForRole('office_staff').some((i) => i.href === '/queue'));
    assert.ok(appNavForRole('executive').some((i) => i.href === '/queue'));
  });

  it('derives office short codes, quick jump names, counter windows, and isolated sample queue boards per office', () => {
    assert.equal(shortOfficeCode('PUP-ACAD', 'Campus Academic Office'), 'ACAD');
    assert.equal(shortOfficeCode('PUP-ADMREG', 'Campus Admission and Registration Section'), 'ADM');
    assert.equal(shortOfficeName('Campus Academic Office', 'PUP-ACAD'), 'Academic Office');
    assert.equal(shortOfficeName('Campus Student Affairs and Services Office', 'PUP-OSAS'), 'Student Affairs (OSAS)');

    const meta = deriveOfficeCounterMeta(
      { office_id: 'o-acad', office_code: 'PUP-ACAD', office_name: 'Campus Academic Office', is_active: true },
      0,
      [],
    );
    assert.equal(meta.shortCode, 'ACAD');
    assert.equal(meta.ticketPrefix, 'ACAD-000');
    assert.equal(meta.counterWindow, 'Window 1 · Academic');
    assert.equal(meta.routingPolicy, 'Priority called first');
    assert.equal(meta.ready, true);

    const customMeta = deriveOfficeCounterMeta(
      { office_id: 'o-reg', office_code: 'PUP-REG', office_name: "Campus Registrar's Office", is_active: true },
      1,
      [{ counter_id: 'c1', office_id: 'o-reg', label: 'Window A · Credentials', is_active: true }],
    );
    assert.equal(customMeta.counterWindow, 'Window A · Credentials');

    const sample = buildSampleQueueBoard({ office_id: 'o-acad', office_code: 'PUP-ACAD', office_name: 'Campus Academic Office' });
    assert.equal(sample.board.office_id, 'o-acad');
    assert.equal(sample.board.called[0].ticket_no, 'ACAD-002');
    assert.equal(sample.board.waiting[0].lane, 'PRIORITY', 'priority ticket routes to the top of waiting queue');
    assert.equal(sample.board.counts.waiting, 3);
    assert.equal(sample.board.counts.waiting_priority, 1);
    assert.equal(sample.history.length, 2);
  });

  it('renders State A (Landing Page office selector, quick jump, and 4-column counter grid) and State B (Active Queue Console)', () => {
    const page = read('app/queue/page.js');
    assert.match(page, /title="Queue"/);
    const panel = read('components/queue/QueuePanel.js');
    assert.doesNotMatch(panel, /RA 11032 &amp; Priority Lane Enabled/);
    assert.match(panel, /Active Service Counter Office/);
    assert.match(panel, /Counter Console Ready/);
    assert.match(panel, /Choose an office to open its live counter queue/);
    assert.match(panel, /Open counter console/);
    assert.match(panel, /Call Next Ticket/);
    assert.match(panel, /Regular Line/);
    assert.match(panel, /Priority \(senior, PWD, pregnant\)/);
    assert.match(panel, /Service \/ Visitor Note \(Optional\)/);
    assert.match(panel, /Called \/ Now Serving/);
    assert.match(panel, /Waiting, in call order/);
    assert.match(panel, /Recently served and skipped tickets/);
  });

  it('organizes the 5-stage queue workflow into a responsive 2-column grid with Stage 5 full-width below', () => {
    const panel = read('components/queue/QueuePanel.js');
    const stageShell = read('components/queue/QueueWorkflowStage.js');

    // Responsive 2-column CSS grid keyed to actual content width next to the sidebar
    assert.match(panel, /className="@container w-full min-w-0"/);
    assert.match(panel, /data-testid="queue-workflow-grid"[\s\S]*?grid-cols-\[minmax\(0,1fr\)\][\s\S]*?items-start[\s\S]*?@3xl:grid-cols-\[minmax\(0,1fr\)_minmax\(0,1fr\)\]/);

    // Exact column grouping: Left [Stage 1, Stage 2], Right [Stage 3, Stage 4], Bottom full-width [Stage 5]
    const leftIdx = panel.indexOf('data-testid="queue-workflow-left"');
    const stage1Idx = panel.indexOf('data-testid="queue-stage-1"');
    const stage2Idx = panel.indexOf('data-testid="queue-stage-2"');
    const rightIdx = panel.indexOf('data-testid="queue-workflow-right"');
    const stage3Idx = panel.indexOf('data-testid="queue-stage-3"');
    const stage4Idx = panel.indexOf('data-testid="queue-stage-4"');
    const stage5Idx = panel.indexOf('data-testid="queue-stage-5"');
    assert.ok(leftIdx > 0 && stage1Idx > leftIdx && stage2Idx > stage1Idx && rightIdx > stage2Idx);
    assert.ok(stage3Idx > rightIdx && stage4Idx > stage3Idx && stage5Idx > stage4Idx);

    assert.match(panel, /<QueueWorkflowStage[\s\S]*?stage=\{1\}[\s\S]*?title="Issue Ticket"[\s\S]*?data-testid="queue-stage-1"/);
    assert.match(panel, /<QueueWorkflowStage[\s\S]*?stage=\{2\}[\s\S]*?title="Waiting, in call order"[\s\S]*?data-testid="queue-stage-2"/);
    assert.match(panel, /<QueueWorkflowStage[\s\S]*?stage=\{3\}[\s\S]*?title=\{readOnly \? 'Next eligible ticket' : 'Call Next'\}[\s\S]*?data-testid="queue-stage-3"/);
    assert.match(panel, /<QueueWorkflowStage[\s\S]*?stage=\{4\}[\s\S]*?title="Called \/ Now Serving"[\s\S]*?data-testid="queue-stage-4"/);
    assert.match(panel, /<QueueWorkflowStage[\s\S]*?stage=\{5\}[\s\S]*?title="Recently Served"[\s\S]*?data-testid="queue-stage-5"[\s\S]*?className="w-full @3xl:col-span-2"/);

    // Primary action remains Add transaction (DEF-03), never Mark as Served
    assert.match(panel, /Add transaction/);
    assert.doesNotMatch(panel, /Mark as Served/);

    // Stage shell keeps PUP maroon badge and card shell without misleading connector arrows or equal-height forcing
    assert.match(stageShell, /bg-pup-maroon/);
    assert.match(stageShell, /\bcard\b/);
    assert.doesNotMatch(stageShell, /connector|<svg/);
    assert.doesNotMatch(stageShell, /\bflex-1\b[^"]*p-4/);
  });

  it('does not render Queue State demo controls or sample preview banners for any role', () => {
    const panel = read('components/queue/QueuePanel.js');
    for (const forbidden of [
      'queue-state-controls',
      'queue-demo-load',
      'queue-demo-reset',
      'Demo: Load Sample Queue',
      'Reset Empty State',
      'Sample Queue Preview Active',
    ]) {
      assert.ok(!panel.includes(forbidden), `unexpected demo control artifact in QueuePanel: ${forbidden}`);
    }
  });

  it('displays persisted requested service(s) on Waiting and Now Serving cards, preselects Start Transaction, and removes skip countdown', () => {
    const emptyTicket = resolveTicketServices({ ticket_no: 'PUP-ACAD-001', note: 'Visitor note only', services: [] });
    assert.equal(emptyTicket.hasServices, false);
    assert.equal(emptyTicket.fallback, 'Service not recorded');
    assert.equal(emptyTicket.heading, 'Requested Service');

    const single = resolveTicketServices({
      ticket_no: 'PUP-ACAD-002',
      services: [{ service_id: 'svc-1', service_name: 'Processing of Application for Change of Enrollment' }],
    });
    assert.equal(single.hasServices, true);
    assert.equal(single.count, 1);
    assert.equal(single.isMultiple, false);
    assert.equal(single.items[0].service_name, 'Processing of Application for Change of Enrollment');

    const multi = resolveTicketServices({
      ticket_no: 'PUP-ACAD-003',
      services: [
        { service_id: 's1', service_name: 'Transcript of Records' },
        { service_id: 's2', service_name: 'Good Moral Certificate' },
        { service_id: 's1', service_name: 'Transcript of Records' },
        { service_id: 's3', service_name: 'Diploma Copy' },
      ],
    });
    assert.equal(multi.count, 3);
    assert.equal(multi.isMultiple, true);
    assert.equal(multi.canExpand, true);
    assert.equal(multi.visibleWhenCollapsed.length, 2);
    assert.equal(multi.hiddenCount, 1);
    assert.equal(multi.heading, 'Requested Services');

    assert.equal(
      buildStartTransactionHref({
        ticket_id: 't-1',
        office_id: 'off-1',
        services: [{ service_id: 'svc-1', service_name: 'TOR' }],
      }),
      '/transactions/new?queue_ticket_id=t-1&office_id=off-1&service_id=svc-1',
    );
    assert.equal(
      buildStartTransactionHref({ ticket_id: 't-2', office_id: 'off-1', services: [] }),
      '/transactions/new?queue_ticket_id=t-2&office_id=off-1',
    );

    const panel = read('components/queue/QueuePanel.js');
    const serviceDisplay = read('components/queue/TicketRequestedServices.js');
    const startForm = read('components/transactions/StartTransactionForm.js');

    // Stage 2 & Stage 4 both render TicketRequestedServices; Stage 4 renders it before Called timestamp and without skip countdown
    const waitingPos = panel.indexOf('<TicketRequestedServices ticket={t} variant="waiting" />');
    const calledPos = panel.indexOf('<TicketRequestedServices ticket={t} variant="called" />');
    const calledAtPos = panel.indexOf('Called {formatDateTime(t.called_at)');
    assert.ok(waitingPos > 0 && calledPos > waitingPos && calledAtPos > calledPos);
    assert.match(panel, /href=\{buildStartTransactionHref\(t\)\}/);
    assert.doesNotMatch(panel, /skipCountdown|countdownPending|Skip available/);

    // TicketRequestedServices displays Service not recorded fallback, break-words wrapping, count badge, and expand toggle
    assert.match(serviceDisplay, /data-testid="ticket-service-name"/);
    assert.match(serviceDisplay, /data-testid="ticket-service-fallback"/);
    assert.match(serviceDisplay, /data-testid="ticket-services-toggle"/);
    assert.match(serviceDisplay, /break-words/);

    // StartTransactionForm supports URLSearchParams preselection for queue_ticket_id and service_id
    assert.match(startForm, /new URLSearchParams\(window\.location\.search\)/);
    assert.match(startForm, /params\.get\('queue_ticket_id'\)/);
    assert.match(startForm, /params\.get\('service_id'\)/);
  });
});

describe('CC040 ticket at Start', () => {
  const board = {
    called: [{ ticket_id: 'c1', ticket_no: 'REG-004', lane: 'REGULAR' }],
    waiting: [{ ticket_id: 'w1', ticket_no: 'REG-006', lane: 'PRIORITY' }, { ticket_id: 'w2', ticket_no: 'REG-005', lane: 'REGULAR' }],
  };
  it('lists the called ticket first, then the waiting line, by display number', () => {
    assert.deepEqual(ticketPickerOptions(board).map((o) => [o.value, o.label]), [
      ['c1', 'REG-004 (called now)'], ['w1', 'REG-006 (waiting, priority)'], ['w2', 'REG-005 (waiting)'],
    ]);
    assert.deepEqual(ticketPickerOptions(null), []);
  });

  it('sends the ticket id only when chosen; an older body is unchanged', () => {
    const form = { ...EMPTY_START_FORM, service_id: 's', client_type: 'EMPLOYEE' };
    assert.deepEqual(buildStartBody({ form, countersEnabled: false }), { service_id: 's', client_type: 'EMPLOYEE', requirements_confirmed: true });
    assert.equal(buildStartBody({ form: { ...form, queue_ticket_id: 'c1' }, countersEnabled: false }).queue_ticket_id, 'c1');
  });

  it('a stale, used or cross-office ticket is shown at the picker', () => {
    for (const [status, code] of [[409, 'QUEUE_TICKET_USED'], [409, 'QUEUE_TICKET_EXPIRED'], [400, 'QUEUE_TICKET_INVALID'], [400, 'QUEUE_TICKET_AFTER_START']]) {
      const r = startErrorResult({ status, code, message: 'm', details: { queue_ticket_id: 'Pick another' } });
      assert.deepEqual([r.kind, r.fieldErrors], ['queue_ticket', { queue_ticket: 'Pick another' }]);
    }
  });

  it('the picker is cleared when the office changes and the wait is never shown as 0 for "no ticket"', () => {
    const source = read('components/transactions/StartTransactionForm.js');
    assert.match(source, /if \(!sameOffice\) setForm\(\(f\) => \(\{ \.\.\.f, queue_ticket_id: '' \}\)\);/);
    assert.equal(queueWaitText(null), null);
    assert.equal(queueWaitText(0), '0 min');
  });

  it('KPI tiles show the queue wait as its own figure; the report keeps it out of its printed table (CSV/Excel only)', () => {
    const tile = tilesFor({ queue_wait: { measured: 4, average_minutes: 7.5 } }).find((t) => t.key === 'queue_wait');
    assert.deepEqual([tile.value, tile.note], ['7.5 min', '4 measured']);
    assert.equal(tilesFor({ queue_wait: { measured: 0, average_minutes: null } }).find((t) => t.key === 'queue_wait').value, '-');
    assert.equal(queueWaitFigure({ queue_wait: { measured: 2, average_minutes: 5 } }), '5 min average (2 measured)');
    assert.equal(queueWaitFigure({ queue_wait: { measured: 0, average_minutes: null } }), 'Not measured');
    const { headings } = officeReportTable({ figures: { services: [], total: { received: 3, results: {} } } });
    assert.ok(!headings.includes('Queue wait'), 'queue wait is a CSV/Excel column since the December 4, 2026 handoff');
  });
});

describe('CC045 receipts', () => {
  const file = (name, size) => ({ name, size });
  const ok = { file: file('r.jpg', 1000), or_number: '0001234', amount: '150.00', receipt_date: '2026-11-12' };
  it('checks the photo and the details like the server', () => {
    assert.deepEqual(receiptFormErrors(ok, '2026-11-13'), {});
    assert.deepEqual(receiptFormErrors({ ...ok, file: file('r.PNG', 2 * 1024 * 1024) }, '2026-11-13'), {}, '2 MB inclusive');
    assert.ok(receiptFormErrors({ ...ok, file: file('r.jpg', 2 * 1024 * 1024 + 1) }, '2026-11-13').file);
    assert.ok(receiptFormErrors({ ...ok, file: file('r.gif', 10) }, '2026-11-13').file);
    assert.ok(receiptFormErrors({ ...ok, file: null }, '2026-11-13').file);
    for (const amount of ['0', '0.00', '1.234', '-1', 'abc', '']) assert.ok(receiptFormErrors({ ...ok, amount }, '2026-11-13').amount, amount);
    assert.ok(receiptFormErrors({ ...ok, or_number: 'a b' }, '2026-11-13').or_number);
    assert.ok(receiptFormErrors({ ...ok, receipt_date: '2026-11-14' }, '2026-11-13').receipt_date);
  });

  it('formats the fixed-precision amount without floats and maps server failures to fields', () => {
    assert.equal(formatAmount('1234567.50'), '₱1,234,567.50');
    assert.equal(formatAmount(null), '-');
    assert.deepEqual(receiptFailure({ status: 400, details: { file: 'Use a JPG or PNG photo.' } }).fields, { file: 'Use a JPG or PNG photo.' });
    assert.match(receiptFailure({ status: 403 }).message, /permission/);
  });

  it('Executive never gets the receipt section; the photo is fetched with the session, not linked', async () => {
    assert.equal(canSeeReceipts('executive'), false);
    assert.ok(['office_staff', 'office_head', 'super_admin'].every(canSeeReceipts));
    const detail = read('components/transactions/TransactionDetail.js');
    assert.match(detail, /!readOnly && canSeeReceipts\(role\) \? <ReceiptPanel/);
    const seen = [];
    const blob = await fetchReceiptImage('t1', { token: async () => 'tok', fetchImpl: async (url, init) => { seen.push([url, init.headers.authorization, init.cache]); return reply(200, 'BYTES'); } });
    assert.equal(blob, 'BYTES');
    assert.deepEqual(seen, [['/api/operations/transactions/t1/receipt/image', 'Bearer tok', 'no-store']]);
    const panel = read('components/transactions/ReceiptPanel.js');
    assert.match(panel, /URL\.revokeObjectURL/);
    assert.ok(!/src=\{`\/api|src="\/api/.test(panel), 'no direct image URL');
  });
});
