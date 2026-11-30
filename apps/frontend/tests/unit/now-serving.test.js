// CC059 "Now serving" TV display: rules, calls, pagination, Manila clock, and source checks (not a browser).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { findOfficeByCode, getNowServing } from '../../src/lib/api/now-serving.js';
import {
  EMPTY_SERVING_TEXT,
  EMPTY_WAITING_TEXT,
  INITIAL,
  REFRESH_MS,
  ROTATE_WAITING_MS,
  WAITING_PAGE_SIZE_COMPACT,
  WAITING_PAGE_SIZE_TALL,
  connectionStatus,
  failed,
  formatManilaClock,
  headline,
  isStale,
  nextWaitingPage,
  paginateWaiting,
  succeeded,
  waitingPageSizeForHeight,
} from '../../src/lib/ui/now-serving.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('calls', () => {
  it('finds the office by its code, ignoring case, from the public list', async () => {
    const f = async () => ({ items: [{ office_id: 'o1', office_code: 'PUP-OSAS', office_name: 'Student Affairs' }] });
    assert.equal((await findOfficeByCode('pup-osas', f)).office_id, 'o1');
    assert.equal(await findOfficeByCode('NOPE', f), null);
  });

  it('reads the public Operations route with the office id', async () => {
    let path;
    await getNowServing('o1', async (p) => { path = p; return {}; });
    assert.equal(path, '/api/operations/queue/public/now-serving?office_id=o1');
  });
});

describe('screen state', () => {
  it('refreshes every 5 seconds and rotates waiting pages every 7 seconds', () => {
    assert.equal(REFRESH_MS, 5000);
    assert.equal(ROTATE_WAITING_MS, 7000);
  });

  it('normalizes multiple called tickets, full waiting queue (untruncated), counts, and legacy payloads', () => {
    const full = succeeded({
      queue_date: '2026-11-30',
      server_time: '2026-11-30T02:30:00.000Z',
      current: 'PUP-ACAD-002',
      next: ['PUP-ACAD-003', 'PUP-ACAD-004', 'PUP-ACAD-005', 'PUP-ACAD-006'],
      called: [
        { ticket_no: 'PUP-ACAD-001', lane: 'PRIORITY', window_label: 'Window 1', state: 'CALLED' },
        { ticket_no: 'PUP-ACAD-002', lane: 'REGULAR', window_label: 'Window 2', state: 'IN_PROGRESS' },
      ],
      waiting: Array.from({ length: 11 }, (_, idx) => ({
        position: idx + 1,
        ticket_no: `PUP-ACAD-${String(idx + 3).padStart(3, '0')}`,
        lane: idx === 0 ? 'PRIORITY' : 'REGULAR',
        requeued: idx === 10,
      })),
      counts: { called: 2, waiting: 11, waiting_priority: 1, waiting_regular: 10, served: 4 },
    }, Date.parse('2026-11-30T02:30:00.000Z')).view;

    assert.equal(full.called.length, 2);
    assert.deepEqual(full.called[1], { ticket_no: 'PUP-ACAD-002', lane: 'REGULAR', window_label: 'Window 2', state: 'IN_PROGRESS' });
    assert.equal(full.waiting.length, 11);
    assert.deepEqual(full.next, ['PUP-ACAD-003', 'PUP-ACAD-004', 'PUP-ACAD-005']);
    assert.equal(full.counts.waiting, 11);
    assert.equal(full.counts.served, 4);

    const legacy = succeeded({ current: 'A-1', next: ['A-2', 'A-3', 'A-4', 'A-5'] }, 1).view;
    assert.equal(legacy.current, 'A-1');
    assert.deepEqual(legacy.next, ['A-2', 'A-3', 'A-4']);
    assert.equal(legacy.waiting.length, 4);
    assert.deepEqual(succeeded({}, 1).view.called, []);
  });

  it('keeps last numbers on failure, marks stale after three failures, reports connection status, and recovers', () => {
    let s = succeeded({ current: 'A-1', next: [] }, 1);
    assert.equal(connectionStatus(s), 'live');
    s = failed(s);
    assert.equal(connectionStatus(s), 'retrying');
    s = failed(s);
    assert.equal(isStale(s), false);
    assert.equal(s.view.current, 'A-1');
    s = failed(s);
    assert.equal(isStale(s), true);
    assert.equal(connectionStatus(s), 'stale');
    const recovered = succeeded({ current: 'A-2', next: [] }, 2);
    assert.equal(isStale(recovered), false);
    assert.equal(connectionStatus(recovered), 'live');
  });

  it('shows unavailable error only when nothing was ever read, and formats required empty states', () => {
    const errState = failed(INITIAL);
    assert.equal(errState.status, 'error');
    assert.equal(connectionStatus(errState), 'unavailable');
    assert.equal(headline({ current: null }), EMPTY_SERVING_TEXT);
    assert.equal(EMPTY_SERVING_TEXT, 'No ticket is currently being served.');
    assert.equal(EMPTY_WAITING_TEXT, 'No visitors are currently waiting.');
    assert.equal(headline({ current: 'A-9' }), 'A-9');
  });

  it('paginates long queues cleanly without dropping items and clamps shrinking lists', () => {
    assert.equal(waitingPageSizeForHeight(768), WAITING_PAGE_SIZE_COMPACT);
    assert.equal(waitingPageSizeForHeight(1080), WAITING_PAGE_SIZE_TALL);

    const waiting = Array.from({ length: 11 }, (_, idx) => ({
      position: idx + 1,
      ticket_no: `PUP-ACAD-${String(idx + 3).padStart(3, '0')}`,
      lane: idx === 0 ? 'PRIORITY' : 'REGULAR',
      requeued: false,
    }));

    const p0 = paginateWaiting(waiting, 0, WAITING_PAGE_SIZE_TALL);
    assert.equal(p0.page, 0);
    assert.equal(p0.totalPages, 2);
    assert.equal(p0.items.length, 8);
    assert.equal(p0.startPosition, 1);
    assert.equal(p0.endPosition, 8);

    const p1 = paginateWaiting(waiting, 1, WAITING_PAGE_SIZE_TALL);
    assert.equal(p1.page, 1);
    assert.equal(p1.items.length, 3);
    assert.equal(p1.startPosition, 9);
    assert.equal(p1.endPosition, 11);

    // If queue shrinks from 11 to 4 while viewing Page 2, clamps back to Page 1 seamlessly
    const shrunk = paginateWaiting(waiting.slice(0, 4), 1, WAITING_PAGE_SIZE_TALL);
    assert.equal(shrunk.page, 0);
    assert.equal(shrunk.totalPages, 1);
    assert.equal(shrunk.items.length, 4);

    assert.equal(nextWaitingPage(0, 2), 1);
    assert.equal(nextWaitingPage(1, 2), 0);
    assert.equal(nextWaitingPage(0, 1), 0);
  });

  it('formats Philippine local time independently of process timezone', () => {
    const ms = Date.parse('2026-11-30T02:45:09.000Z'); // 10:45:09 AM PHT
    assert.deepEqual(formatManilaClock(ms), {
      time: '10:45:09 AM',
      shortTime: '10:45 AM',
      date: 'Nov 30, 2026',
    });
  });
});

describe('screen source & layout contract', () => {
  it('is public (no AppShell, no apiFetch), leaks no personal fields, and implements the 80:20 TV display requirements', () => {
    const src = read('src/components/queue/NowServingScreen.js');
    const qrSrc = read('src/components/offices/OfficeQr.js');
    const cssSrc = read('src/app/globals.css');

    assert.ok(!src.includes('AppShell') && !src.includes('apiFetch'));
    assert.ok(!/email|full_?name|student_number|client_reference|device_token|started_at|called_by|issued_by/i.test(src));

    assert.match(src, /queue-tv-layout/);
    assert.match(src, /queue-monitoring/);
    assert.match(src, /queue-qr-panel/);
    assert.match(src, /OfficeQr/);
    assert.match(src, /NEED A QUEUE NUMBER\?/);
    assert.match(src, /Scan the QR code using your phone camera\./);
    assert.match(src, /HOW TO GET YOUR TICKET/);
    assert.match(src, /No account or personal information required\./);

    assert.match(qrSrc, /\/queue\/take\?office=/);
    assert.match(qrSrc, /office-qr-fallback/);

    assert.match(cssSrc, /\.queue-tv-layout/);
    assert.match(cssSrc, /minmax\(0,\s*4fr\)\s+minmax\(260px,\s*1fr\)/);
    assert.match(cssSrc, /minmax\(0,\s*4fr\)\s+minmax\(280px,\s*1fr\)/);

    assert.match(read('src/app/queue/[officeCode]/now-serving/page.js'), /NowServingScreen/);
  });
});
