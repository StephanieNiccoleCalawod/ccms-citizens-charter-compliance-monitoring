import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  ALL_OFFICES_CHANNEL, CAMPUS_CHANNEL, createSubscriberTokenRequest, officeChannel, publishRefresh, realtimeConfigured, signalForAudit, subscriberCapability, subscriberChannels, userChannel,
} from '../src/realtime.js';

const OFFICE = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const on = { ABLY_API_KEY: 'app.key:secret' };

// A fake Ably REST client: records every publish and every token request. No network.
const fakeClient = ({ failPublish = false, slow = false } = {}) => {
  const published = [];
  const tokens = [];
  return {
    published, tokens,
    client: {
      auth: { createTokenRequest: async (params) => { tokens.push(params); return { keyName: 'app.key', mac: 'x', ...params }; } },
      channels: { get: (name) => ({ publish: async (event, data) => {
        if (failPublish) throw new Error('ably is down');
        if (slow) await new Promise((resolve) => setTimeout(resolve, 200));
        published.push({ name, event, data });
      } }) },
    },
  };
};

describe('push is off unless it is configured', () => {
  it('needs ABLY_API_KEY, and NOTIFICATIONS_REALTIME=off switches it off', () => {
    assert.equal(realtimeConfigured({}), false);
    assert.equal(realtimeConfigured({ ABLY_API_KEY: '  ' }), false);
    assert.equal(realtimeConfigured(on), true);
    assert.equal(realtimeConfigured({ ...on, NOTIFICATIONS_REALTIME: 'off' }), false);
  });

  it('makes no client, no token request and no publish when it is off', async () => {
    const never = async () => assert.fail('must not create a client');
    assert.equal(await createSubscriberTokenRequest({ id: USER, role: 'office_head', officeId: OFFICE }, { env: {}, createClient: never }), null);
    assert.deepEqual(await publishRefresh({ channels: [officeChannel(OFFICE)], feeds: ['oversight'], env: {}, createClient: never }), { sent: false, reason: 'off' });
  });
});

describe('what a person may subscribe to', () => {
  it('an office person: their office, the campus and themselves, subscribe only', () => {
    const capability = subscriberCapability({ id: USER, role: 'office_staff', officeId: OFFICE });
    assert.deepEqual(Object.keys(capability).sort(), [CAMPUS_CHANNEL, officeChannel(OFFICE), userChannel(USER)].sort());
    for (const rights of Object.values(capability)) assert.deepEqual(rights, ['subscribe']);
    assert.ok(!(officeChannel(OTHER) in capability), 'never another office');
  });

  it('the Super Admin hears every office through one channel, and still only subscribes', () => {
    const capability = subscriberCapability({ id: USER, role: 'super_admin' });
    assert.deepEqual(Object.keys(capability).sort(), [ALL_OFFICES_CHANNEL, CAMPUS_CHANNEL, userChannel(USER)].sort());
    assert.ok(Object.values(capability).every((rights) => rights.length === 1 && rights[0] === 'subscribe'));
  });

  it('the Executive has no bell, and a bad office id gets no office channel', () => {
    assert.equal(subscriberCapability({ id: USER, role: 'executive' }), null);
    assert.deepEqual(subscriberChannels({ id: USER, role: 'executive' }), []);
    assert.equal(officeChannel('not-an-id'), null);
    assert.ok(!Object.keys(subscriberCapability({ id: USER, role: 'office_head', officeId: '../etc' })).some((name) => name.includes('..')));
  });

  it('the token request names the person, limits them to those channels, and never contains the key secret', async () => {
    const fake = fakeClient();
    const request = await createSubscriberTokenRequest({ id: USER, role: 'office_head', officeId: OFFICE }, { env: on, createClient: async () => fake.client });
    assert.equal(request.clientId, USER);
    assert.ok(request.ttl <= 60 * 60 * 1000);
    assert.ok(officeChannel(OFFICE) in request.capability);
    assert.ok(!JSON.stringify(request).includes('secret'));
  });
});

describe('publishing a refresh signal', () => {
  it('sends one refresh message with only the feed names and a time, to each channel', async () => {
    const fake = fakeClient();
    const result = await publishRefresh({ channels: [officeChannel(OFFICE), CAMPUS_CHANNEL, officeChannel(OFFICE)], feeds: ['operations'], env: on, createClient: async () => fake.client, now: () => new Date('2026-12-06T10:00:00.000Z') });
    assert.equal(result.sent, true);
    assert.deepEqual(fake.published.map((m) => m.name).sort(), [ALL_OFFICES_CHANNEL, CAMPUS_CHANNEL, officeChannel(OFFICE)].sort());
    for (const message of fake.published) {
      assert.equal(message.event, 'refresh');
      assert.deepEqual(message.data, { feeds: ['operations'], at: '2026-12-06T10:00:00.000Z' });
    }
  });

  it('a person-only signal does not go to the all-offices channel', async () => {
    const fake = fakeClient();
    await publishRefresh({ channels: [userChannel(USER)], feeds: ['oversight'], env: on, createClient: async () => fake.client });
    assert.deepEqual(fake.published.map((m) => m.name), [userChannel(USER)]);
  });

  it('never throws and never fails the request: an Ably error, a slow Ably, no channel, no feed', async () => {
    assert.deepEqual(await publishRefresh({ channels: [officeChannel(OFFICE)], feeds: ['oversight'], env: on, createClient: async () => fakeClient({ failPublish: true }).client }), { sent: false, reason: 'failed' });
    const slow = await publishRefresh({ channels: [officeChannel(OFFICE)], feeds: ['oversight'], env: on, timeoutMs: 20, createClient: async () => fakeClient({ slow: true }).client });
    assert.deepEqual(slow, { sent: false, reason: 'failed' });
    assert.equal((await publishRefresh({ channels: [], feeds: ['oversight'], env: on, createClient: async () => fakeClient().client })).reason, 'no channel');
    assert.equal((await publishRefresh({ channels: [CAMPUS_CHANNEL], feeds: ['nothing'], env: on, createClient: async () => fakeClient().client })).reason, 'no feed');
    assert.equal((await publishRefresh({ channels: [CAMPUS_CHANNEL], feeds: ['oversight'], env: on, createClient: async () => { throw new Error('no client'); } })).sent, false);
    assert.equal((await publishRefresh()).sent, false, 'no arguments is a safe no-op');
  });
});

describe('which audit events cause a signal', () => {
  it('a calendar change goes to its office (or the campus when it has none) and moves both feeds', () => {
    assert.deepEqual(signalForAudit({ action: 'CALENDAR_EXCEPTION_ADDED', officeId: OFFICE }), { channels: [officeChannel(OFFICE)], feeds: ['oversight', 'operations'] });
    assert.deepEqual(signalForAudit({ action: 'CALENDAR_EXCEPTION_REMOVED', officeId: null }), { channels: [CAMPUS_CHANNEL], feeds: ['oversight', 'operations'] });
  });

  it('an access answer goes to that person only', () => {
    assert.deepEqual(signalForAudit({ action: 'ACCESS_GRANTED', entityType: 'access_request', afterValue: { account_id: USER } }), { channels: [userChannel(USER)], feeds: ['oversight'] });
    assert.equal(signalForAudit({ action: 'ACCESS_GRANTED', entityType: 'access_request', afterValue: {} }), null);
    assert.equal(signalForAudit({ action: 'ACCESS_GRANTED', entityType: 'something_else', afterValue: { account_id: USER } }), null);
  });

  it('a published staff report goes to its office; anything else sends nothing', () => {
    assert.deepEqual(signalForAudit({ action: 'STAFF_REPORT_PUBLISHED', office_id: OFFICE }), { channels: [officeChannel(OFFICE)], feeds: ['oversight'] });
    assert.equal(signalForAudit({ action: 'STAFF_REPORT_PUBLISHED' }), null);
    assert.equal(signalForAudit({ action: 'ACCOUNT_CREATED', officeId: OFFICE }), null);
    assert.equal(signalForAudit(null), null);
  });
});
