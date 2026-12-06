// The bell's push token (Ably). The Ably library signs the token request offline, so a made-up key is enough: no network, no Ably account.
import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { GET as tokenRoute } from '../src/app/api/analytics/notifications/realtime/route.js';
import { OFFICE_A, call, req, setupTestEnv, tokens } from './helpers.js';

const KEY = 'testapp.keyid:test-secret-never-sent';
let env;
before(async () => { env = await setupTestEnv(); });
after(async () => { delete process.env.ABLY_API_KEY; delete process.env.NOTIFICATIONS_REALTIME; await env?.teardown(); });
const get = (token) => call(tokenRoute, req('GET', '/analytics/notifications/realtime', { token }));
const capabilityOf = (body) => JSON.parse(body.token_request.capability);

describe('GET /analytics/notifications/realtime', () => {
  it('needs a token, and the Executive has no bell', async () => {
    process.env.ABLY_API_KEY = KEY;
    assert.equal((await get(undefined)).status, 401);
    assert.equal((await get(tokens.executive)).status, 403);
  });

  it('says push is off (200, enabled: false) when there is no Ably key, or it is switched off', async () => {
    delete process.env.ABLY_API_KEY;
    const none = await get(tokens.officeHeadA);
    assert.equal(none.status, 200);
    assert.deepEqual(none.body, { enabled: false });
    process.env.ABLY_API_KEY = KEY;
    process.env.NOTIFICATIONS_REALTIME = 'off';
    assert.deepEqual((await get(tokens.officeHeadA)).body, { enabled: false });
    delete process.env.NOTIFICATIONS_REALTIME;
  });

  it('an Office Head gets a token that can only subscribe to their own office, the campus and themselves', async () => {
    process.env.ABLY_API_KEY = KEY;
    const res = await get(tokens.officeHeadA);
    assert.equal(res.status, 200);
    assert.equal(res.body.enabled, true);
    const capability = capabilityOf(res.body);
    assert.deepEqual(Object.keys(capability).sort(), res.body.channels.sort());
    assert.ok(`notif:office:${OFFICE_A}` in capability);
    assert.ok('notif:campus' in capability);
    for (const rights of Object.values(capability)) assert.deepEqual(rights, ['subscribe']);
    assert.ok(!Object.keys(capability).some((name) => name.includes('*') || name === 'notif:all'), 'no wildcard and no all-offices channel for an office person');
    assert.ok(res.body.token_request.ttl <= 3_600_000);
  });

  it('never sends the key secret, and the Office Staff of that office get the same office', async () => {
    process.env.ABLY_API_KEY = KEY;
    const head = await get(tokens.officeHeadA);
    const staff = await get(tokens.officeStaffA);
    assert.ok(!JSON.stringify(head.body).includes('test-secret-never-sent'));
    assert.equal(head.body.token_request.keyName, 'testapp.keyid');
    assert.ok(`notif:office:${OFFICE_A}` in capabilityOf(staff.body));
    assert.notEqual(head.body.token_request.clientId, staff.body.token_request.clientId);
  });

  it('the Super Admin gets the all-offices channel, still subscribe only', async () => {
    process.env.ABLY_API_KEY = KEY;
    const res = await get(tokens.superAdmin);
    const capability = capabilityOf(res.body);
    assert.ok('notif:all' in capability && 'notif:campus' in capability);
    assert.ok(Object.values(capability).every((rights) => rights.length === 1 && rights[0] === 'subscribe'));
  });
});
