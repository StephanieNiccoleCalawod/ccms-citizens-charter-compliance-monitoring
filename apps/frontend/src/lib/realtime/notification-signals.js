// The bell's push connection (Ably). A signal only says "ask the API again"; it never carries a notice. When push is off, cannot start or
// drops, the bell keeps polling, so nothing here can hide a notice. Pure parts are exported for tests; the Ably client is injected.

export const FAST_POLL_MS = 60_000; // push is not connected: the old once-a-minute poll
export const SLOW_POLL_MS = 300_000; // push is connected: a slow safety net, and the only way time-based notices (a deadline getting close) show up
export const REFRESH_EVENT = 'refresh';
export const ALL_FEEDS = Object.freeze(['oversight', 'operations']);

/** The poll interval for the push state. */
export const pollIntervalFor = (connected) => (connected ? SLOW_POLL_MS : FAST_POLL_MS);

/** The feeds a signal names; anything unusable means "both", so a odd message still causes a refresh. */
export function feedsFromSignal(data) {
  const named = Array.isArray(data?.feeds) ? data.feeds.filter((feed) => ALL_FEEDS.includes(feed)) : [];
  return named.length ? named : [...ALL_FEEDS];
}

async function defaultCreateRealtime(options) {
  const ably = await import('ably');
  const Realtime = ably.Realtime ?? ably.default?.Realtime;
  return new Realtime(options);
}

/**
 * Connects, subscribes to the person's own channels and calls onSignal(feeds) on every refresh message.
 * Returns { close } or null when push is off (the server says so, or it cannot be reached): then there is nothing to clean up.
 *   fetchSetup()        GET the server's { enabled, token_request, channels }; called again whenever Ably needs a new token
 *   onSignal(feeds)     a refresh message arrived, or the connection came back (a message may have been missed)
 *   onConnectedChange(isConnected)
 */
export async function connectNotificationSignals({ fetchSetup, onSignal, onConnectedChange, createRealtime = defaultCreateRealtime }) {
  let first;
  try {
    first = await fetchSetup();
  } catch {
    return null;
  }
  if (!first?.enabled || !first.token_request || !Array.isArray(first.channels) || !first.channels.length) return null;

  let firstUsed = false;
  const authCallback = (_params, callback) => {
    (async () => {
      if (!firstUsed) { firstUsed = true; return first.token_request; }
      const next = await fetchSetup();
      if (!next?.enabled || !next.token_request) throw new Error('push is off');
      return next.token_request;
    })().then((request) => callback(null, request), (error) => callback(error, null));
  };

  let client;
  try {
    client = await createRealtime({ authCallback });
  } catch {
    return null;
  }

  let connected = false;
  const setConnected = (value) => {
    if (value === connected) return;
    connected = value;
    onConnectedChange?.(value);
  };
  client.connection.on((change) => {
    const state = change?.current;
    if (state === 'connected') {
      const wasDown = connected === false;
      setConnected(true);
      if (wasDown) onSignal?.([...ALL_FEEDS]); // catch up on anything sent while we were not connected
    } else if (['disconnected', 'suspended', 'failed', 'closed'].includes(state)) {
      setConnected(false);
    }
  });
  for (const name of first.channels) {
    client.channels.get(name).subscribe(REFRESH_EVENT, (message) => onSignal?.(feedsFromSignal(message?.data)));
  }

  return {
    close() {
      try { client.close(); } catch { /* already closed */ }
    },
  };
}
