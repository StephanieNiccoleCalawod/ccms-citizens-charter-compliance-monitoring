// "Now serving" TV display rules (CC059). Pure JS (zero JSX, zero server-local Date methods), tested without a browser.
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const REFRESH_MS = 5000; // polls every 5 seconds
export const STALE_AFTER_FAILURES = 3; // marks display data stale after 3 consecutive failures
export const ROTATE_WAITING_MS = 7000; // rotates waiting queue pages smoothly without interrupting readers
export const WAITING_PAGE_SIZE_TALL = 8; // 2x4 grid on Full HD / portrait
export const WAITING_PAGE_SIZE_COMPACT = 6; // 2x3 grid on 1366x768 landscape
export const EMPTY_SERVING_TEXT = 'No ticket is currently being served.';
export const EMPTY_WAITING_TEXT = 'No visitors are currently waiting.';

/** Initial poller state. A failed read after initial load keeps last known numbers so the TV never goes blank. */
export const INITIAL = Object.freeze({ status: 'loading', view: null, failures: 0, updatedAt: null });

export function succeeded(view, nowMs = Date.now()) {
  const rawCalled = Array.isArray(view?.called)
    ? view.called
      .filter((item) => typeof item?.ticket_no === 'string' && item.ticket_no.trim() !== '')
      .map((item, idx) => ({
        ticket_no: item.ticket_no,
        lane: item.lane === 'PRIORITY' ? 'PRIORITY' : 'REGULAR',
        window_label: typeof item.window_label === 'string' && item.window_label.trim() ? item.window_label.trim() : `Window ${idx + 1}`,
        state: item.state === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'CALLED',
      }))
    : (typeof view?.current === 'string' && view.current.trim() !== ''
      ? [{ ticket_no: view.current, lane: 'REGULAR', window_label: 'Window 1', state: 'CALLED' }]
      : []);

  const rawWaiting = Array.isArray(view?.waiting)
    ? view.waiting
      .filter((item) => typeof item?.ticket_no === 'string' && item.ticket_no.trim() !== '')
      .map((item, idx) => ({
        position: Number.isFinite(Number(item.position)) && Number(item.position) > 0 ? Number(item.position) : idx + 1,
        ticket_no: item.ticket_no,
        lane: item.lane === 'PRIORITY' ? 'PRIORITY' : 'REGULAR',
        requeued: Boolean(item.requeued),
      }))
    : (Array.isArray(view?.next)
      ? view.next
        .filter((t) => typeof t === 'string' && t.trim() !== '')
        .map((ticketNo, idx) => ({ position: idx + 1, ticket_no: ticketNo, lane: 'REGULAR', requeued: false }))
      : []);

  const next = Array.isArray(view?.next)
    ? view.next.filter((t) => typeof t === 'string' && t.trim() !== '').slice(0, 3)
    : rawWaiting.slice(0, 3).map((w) => w.ticket_no);

  const serverTime = typeof view?.server_time === 'string' && !Number.isNaN(Date.parse(view.server_time))
    ? view.server_time
    : null;
  const serverOffsetMs = serverTime && Number.isFinite(nowMs) ? Date.parse(serverTime) - nowMs : 0;

  const waitingPriority = rawWaiting.filter((w) => w.lane === 'PRIORITY').length;
  const rawCounts = view?.counts ?? {};
  const counts = {
    called: Number.isFinite(Number(rawCounts.called)) ? Number(rawCounts.called) : rawCalled.length,
    waiting: Number.isFinite(Number(rawCounts.waiting)) ? Number(rawCounts.waiting) : rawWaiting.length,
    waiting_priority: Number.isFinite(Number(rawCounts.waiting_priority)) ? Number(rawCounts.waiting_priority) : waitingPriority,
    waiting_regular: Number.isFinite(Number(rawCounts.waiting_regular)) ? Number(rawCounts.waiting_regular) : (rawWaiting.length - waitingPriority),
    served: Number.isFinite(Number(rawCounts.served)) ? Number(rawCounts.served) : 0,
  };

  return {
    status: 'ready',
    view: {
      queue_date: typeof view?.queue_date === 'string' ? view.queue_date : null,
      server_time: serverTime,
      serverOffsetMs,
      current: typeof view?.current === 'string' && view.current.trim() !== ''
        ? view.current
        : (rawCalled[rawCalled.length - 1]?.ticket_no ?? null),
      next,
      called: rawCalled,
      waiting: rawWaiting,
      counts,
    },
    failures: 0,
    updatedAt: nowMs,
  };
}

export const failed = (state) => ({ ...state, status: state.view ? state.status : 'error', failures: state.failures + 1 });
export const isStale = (state) => Boolean(state.view) && state.failures >= STALE_AFTER_FAILURES;

export function connectionStatus(state) {
  if (!state?.view && state?.status === 'error') return 'unavailable';
  if (isStale(state)) return 'stale';
  if (state?.view && state.failures > 0) return 'retrying';
  if (state?.status === 'ready') return 'live';
  return 'loading';
}

export const headline = (view) => (view?.current ? view.current : EMPTY_SERVING_TEXT);

export function waitingPageSizeForHeight(height) {
  if (Number.isFinite(height) && height > 0 && height < 860) return WAITING_PAGE_SIZE_COMPACT;
  return WAITING_PAGE_SIZE_TALL;
}

export function paginateWaiting(waiting, pageIndex = 0, pageSize = WAITING_PAGE_SIZE_TALL) {
  const list = Array.isArray(waiting) ? waiting : [];
  if (list.length === 0) {
    return { items: [], page: 0, totalPages: 1, totalItems: 0, startPosition: 0, endPosition: 0 };
  }
  const safeSize = Math.max(1, Number.isInteger(pageSize) ? pageSize : WAITING_PAGE_SIZE_TALL);
  const totalPages = Math.max(1, Math.ceil(list.length / safeSize));
  const safePage = Math.min(Math.max(0, Number.isInteger(pageIndex) ? pageIndex : 0), totalPages - 1);
  const startIndex = safePage * safeSize;
  const items = list.slice(startIndex, startIndex + safeSize);
  return {
    items,
    page: safePage,
    totalPages,
    totalItems: list.length,
    startPosition: items[0]?.position ?? startIndex + 1,
    endPosition: items[items.length - 1]?.position ?? startIndex + items.length,
  };
}

export function nextWaitingPage(currentPage, totalPages) {
  if (!Number.isFinite(totalPages) || totalPages <= 1) return 0;
  return (Math.max(0, currentPage) + 1) % totalPages;
}

/** Formats an epoch ms instant as Philippine local time (Asia/Manila, UTC+8) using UTC getters only. */
export function formatManilaClock(ms) {
  if (!Number.isFinite(ms)) return { time: '', shortTime: '', date: '' };
  const manila = new Date(ms + MANILA_OFFSET_MS);
  if (Number.isNaN(manila.getTime())) return { time: '', shortTime: '', date: '' };
  const hours24 = manila.getUTCHours();
  const suffix = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const mins = String(manila.getUTCMinutes()).padStart(2, '0');
  const secs = String(manila.getUTCSeconds()).padStart(2, '0');
  const month = SHORT_MONTHS[manila.getUTCMonth()];
  const day = manila.getUTCDate();
  const year = manila.getUTCFullYear();
  return {
    time: `${hours12}:${mins}:${secs} ${suffix}`,
    shortTime: `${hours12}:${mins} ${suffix}`,
    date: `${month} ${day}, ${year}`,
  };
}
