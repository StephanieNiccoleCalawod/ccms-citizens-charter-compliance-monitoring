// Notification push (Ably). A message here only says "ask again": it never carries a notice, a name, a reference or any other
// data, so the person's own office and role checks (and read marks) still decide what they see. The bell fetches the notices
// through the normal API after a signal.
//
//   channels   notif:office:<officeId>   everyone of that office
//              notif:all                 the Super Admin: every office's signal is also sent here (Ably cannot subscribe to a wildcard)
//              notif:campus              everyone who has a bell (a campus-wide change)
//              notif:user:<accountId>    one person (for example an access request answer)
//   event      refresh   { feeds: ['oversight' | 'operations', ...], at }
//
// The Ably key (ABLY_API_KEY) stays on the server. The browser only gets a short-lived token request that can SUBSCRIBE to its own
// channels. Off unless ABLY_API_KEY is set; NOTIFICATIONS_REALTIME=off switches it off even then. Publishing never throws and never
// holds a business request for long: a failed or slow publish is skipped, and the bell's slow poll still catches up.
import { ROLES } from './roles.js';

export const REFRESH_EVENT = 'refresh';
export const CAMPUS_CHANNEL = 'notif:campus';
export const ALL_OFFICES_CHANNEL = 'notif:all';
export const FEEDS = Object.freeze(['oversight', 'operations']);
export const TOKEN_TTL_MS = 60 * 60 * 1000;
export const PUBLISH_TIMEOUT_MS = 1500;

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idPart = (id) => {
  const text = String(id ?? '').trim().toLowerCase();
  return ID_PATTERN.test(text) ? text : null;
};

export const officeChannel = (officeId) => (idPart(officeId) ? `notif:office:${idPart(officeId)}` : null);
export const userChannel = (accountId) => (idPart(accountId) ? `notif:user:${idPart(accountId)}` : null);

export const realtimeConfigured = (env = process.env) =>
  Boolean(String(env.ABLY_API_KEY ?? '').trim()) && String(env.NOTIFICATIONS_REALTIME ?? '').trim().toLowerCase() !== 'off';

/** What one person's token may do: SUBSCRIBE only, on their own channels. Nobody can publish from the browser. */
export function subscriberCapability(actor) {
  if (!actor || actor.role === ROLES.EXECUTIVE) return null; // the Executive has no bell
  const capability = { [CAMPUS_CHANNEL]: ['subscribe'] };
  const own = userChannel(actor.id);
  if (own) capability[own] = ['subscribe'];
  if (actor.role === ROLES.SUPER_ADMIN) capability[ALL_OFFICES_CHANNEL] = ['subscribe'];
  else if (officeChannel(actor.officeId)) capability[officeChannel(actor.officeId)] = ['subscribe'];
  return capability;
}

/** The channel names a person's bell should subscribe to (the keys of their capability). */
export const subscriberChannels = (actor) => Object.keys(subscriberCapability(actor) ?? {});

let cached = null;
/** One Ably REST client per key, kept while the function instance is warm. */
async function defaultCreateClient(key) {
  if (cached?.key === key) return cached.client;
  const ably = await import('ably');
  const Rest = ably.Rest ?? ably.default?.Rest;
  const client = new Rest({ key });
  cached = { key, client };
  return client;
}

/** The token request the browser hands to Ably, or null when push is off or the person has no bell. */
export async function createSubscriberTokenRequest(actor, { env = process.env, createClient = defaultCreateClient } = {}) {
  if (!realtimeConfigured(env)) return null;
  const capability = subscriberCapability(actor);
  if (!capability) return null;
  const client = await createClient(String(env.ABLY_API_KEY).trim());
  return client.auth.createTokenRequest({ clientId: String(actor.id), capability, ttl: TOKEN_TTL_MS });
}

const withTimeout = (promise, ms) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });

/**
 * Tells the bells on these channels to ask again. Returns { sent }. Never throws: a missing key, a bad channel or an Ably outage
 * just means no signal (the slow poll still finds the change). Await it before the response is sent, because a serverless function
 * can stop as soon as it answers.
 */
export async function publishRefresh({ channels, feeds = FEEDS, env = process.env, createClient = defaultCreateClient, timeoutMs = PUBLISH_TIMEOUT_MS, now = () => new Date() } = {}) {
  try {
    if (!realtimeConfigured(env)) return { sent: false, reason: 'off' };
    const names = [...new Set((channels ?? []).filter(Boolean))];
    if (names.some((name) => name.startsWith('notif:office:'))) names.push(ALL_OFFICES_CHANNEL); // the Super Admin hears every office
    if (!names.length) return { sent: false, reason: 'no channel' };
    const wanted = FEEDS.filter((feed) => feeds.includes(feed));
    if (!wanted.length) return { sent: false, reason: 'no feed' };
    const client = await createClient(String(env.ABLY_API_KEY).trim());
    const data = { feeds: wanted, at: now().toISOString() };
    await withTimeout(Promise.all(names.map((name) => client.channels.get(name).publish(REFRESH_EVENT, data))), timeoutMs);
    return { sent: true, channels: names.length };
  } catch {
    return { sent: false, reason: 'failed' };
  }
}

/** The signal an audit event should cause, or null. Pure. The audit trail reaches Oversight later than the change, so this fires when the notice can really be read. */
export function signalForAudit(event) {
  const action = String(event?.action ?? '');
  const office = officeChannel(event?.officeId ?? event?.office_id);
  const entityType = String(event?.entityType ?? event?.entity_type ?? '');
  if (action.startsWith('CALENDAR_EXCEPTION_')) {
    // A calendar change moves the Oversight notice and the working-time limits Operations scores against.
    return { channels: [office ?? CAMPUS_CHANNEL], feeds: ['oversight', 'operations'] };
  }
  if (action.startsWith('ACCESS_') && entityType === 'access_request') {
    const after = event?.afterValue ?? event?.after_value;
    const person = userChannel(after?.account_id);
    return person ? { channels: [person], feeds: ['oversight'] } : null;
  }
  if (action === 'STAFF_REPORT_PUBLISHED') return office ? { channels: [office], feeds: ['oversight'] } : null;
  return null;
}
