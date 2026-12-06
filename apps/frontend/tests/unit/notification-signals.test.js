import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { FAST_POLL_MS, SLOW_POLL_MS, connectNotificationSignals, feedsFromSignal, pollIntervalFor } from '../../src/lib/realtime/notification-signals.js';

const setup = (over = {}) => ({ enabled: true, token_request: { keyName: 'app.key', mac: 'x' }, channels: ['notif:campus', 'notif:office:o1'], ...over });

// A fake Ably Realtime client: tests drive connection changes and messages by hand. No network, no ably package.
function fakeRealtime() {
  const handlers = { connection: null, channels: new Map() };
  const state = { closed: false, authCallback: null };
  return {
    handlers, state,
    create: async ({ authCallback }) => {
      state.authCallback = authCallback;
      return {
        connection: { on: (fn) => { handlers.connection = fn; } },
        channels: { get: (name) => ({ subscribe: (event, fn) => { handlers.channels.set(name, { event, fn }); } }) },
        close: () => { state.closed = true; },
      };
    },
  };
}

describe('the poll interval', () => {
  it('is a minute without push and five minutes with it', () => {
    assert.equal(pollIntervalFor(false), FAST_POLL_MS);
    assert.equal(pollIntervalFor(true), SLOW_POLL_MS);
    assert.ok(SLOW_POLL_MS > FAST_POLL_MS);
  });
});

describe('what a signal names', () => {
  it('keeps the known feeds, and an unusable message means both', () => {
    assert.deepEqual(feedsFromSignal({ feeds: ['operations'] }), ['operations']);
    assert.deepEqual(feedsFromSignal({ feeds: ['oversight', 'bogus'] }), ['oversight']);
    for (const data of [null, undefined, {}, { feeds: [] }, { feeds: ['bogus'] }, 'refresh']) assert.deepEqual(feedsFromSignal(data), ['oversight', 'operations']);
  });
});

describe('connecting', () => {
  it('stays off (returns null, makes no client) when the server says push is off, is unreachable or sends no channels', async () => {
    const never = async () => assert.fail('must not create a client');
    for (const fetchSetup of [async () => ({ enabled: false }), async () => null, async () => { throw new Error('offline'); }, async () => setup({ channels: [] }), async () => setup({ token_request: null })]) {
      assert.equal(await connectNotificationSignals({ fetchSetup, onSignal: never, createRealtime: never }), null);
    }
  });

  it('returns null when the Ably client cannot be made, so the bell keeps polling', async () => {
    const result = await connectNotificationSignals({ fetchSetup: async () => setup(), onSignal: () => {}, createRealtime: async () => { throw new Error('blocked'); } });
    assert.equal(result, null);
  });

  it('subscribes to every channel the server named and signals the feeds of a refresh message', async () => {
    const fake = fakeRealtime();
    const signals = [];
    const connection = await connectNotificationSignals({ fetchSetup: async () => setup(), onSignal: (feeds) => signals.push(feeds), createRealtime: fake.create });
    assert.deepEqual([...fake.handlers.channels.keys()].sort(), ['notif:campus', 'notif:office:o1']);
    assert.equal(fake.handlers.channels.get('notif:campus').event, 'refresh');
    fake.handlers.channels.get('notif:office:o1').fn({ data: { feeds: ['operations'], at: 'x' } });
    fake.handlers.channels.get('notif:campus').fn({ data: null });
    assert.deepEqual(signals, [['operations'], ['oversight', 'operations']]);
    connection.close();
    assert.equal(fake.state.closed, true);
  });

  it('reports connected and dropped, and catches up with one signal when it reconnects', async () => {
    const fake = fakeRealtime();
    const changes = [];
    const signals = [];
    await connectNotificationSignals({ fetchSetup: async () => setup(), onSignal: (feeds) => signals.push(feeds), onConnectedChange: (value) => changes.push(value), createRealtime: fake.create });
    const emit = (current) => fake.handlers.connection({ current });
    emit('connecting'); emit('connected');
    assert.deepEqual(changes, [true]);
    assert.equal(signals.length, 1, 'the first connect also refreshes once');
    emit('disconnected'); emit('suspended');
    assert.deepEqual(changes, [true, false], 'a repeated drop is reported once');
    emit('connected');
    assert.deepEqual(changes, [true, false, true]);
    assert.equal(signals.length, 2);
    emit('failed');
    assert.deepEqual(changes, [true, false, true, false]);
  });

  it('uses the first token request once, then asks the server for a fresh one, and an off answer is an error', async () => {
    const fake = fakeRealtime();
    let calls = 0;
    const fetchSetup = async () => { calls += 1; return calls < 3 ? setup({ token_request: { keyName: 'app.key', mac: `m${calls}` } }) : { enabled: false }; };
    await connectNotificationSignals({ fetchSetup, onSignal: () => {}, createRealtime: fake.create });
    const ask = () => new Promise((resolve) => fake.state.authCallback({}, (error, request) => resolve({ error, request })));
    assert.equal((await ask()).request.mac, 'm1');
    assert.equal(calls, 1, 'the first request reuses the setup call');
    assert.equal((await ask()).request.mac, 'm2');
    const off = await ask();
    assert.ok(off.error instanceof Error);
    assert.equal(off.request, null);
  });
});
