import { buildErrorBody, clientIp, createDbStore, createRateLimiter } from 'ccms-shared';
import { getDb } from '../../lib/data-source.js';

// CC039: the public "Take a ticket" endpoint is limited per client address BEFORE any number is allocated, with the shared
// ccms-shared fixed-window limiter on this service's own rate_limit_hits table (so it holds across serverless instances).
// The client address is clientIp(): the first X-Forwarded-For entry, which the gateway forwards unchanged from the platform
// in front of it (the same convention as the public catalogue and complaints).
//
// TEAM DEFAULT: 10 tickets per client address per 10 minutes. Override with QUEUE_TICKET_RATE_LIMIT (requests) and
// QUEUE_TICKET_RATE_WINDOW_SECONDS. A shared kiosk or campus NAT puts many people behind one address: raise the limit there
// rather than switching it off.
export const QUEUE_RATE_DEFAULTS = Object.freeze({ limit: 10, windowSeconds: 600 });
export const PUBLIC_READ_RATE_DEFAULTS = Object.freeze({ limit: 90, windowSeconds: 60 });
export const PUBLIC_CANCEL_RATE_DEFAULTS = Object.freeze({ limit: 20, windowSeconds: 600 });
export const RATE_LIMITED = 'Too many tickets were requested from this device. Please wait a moment and try again.';

let limiter = null;
const current = () => (limiter ??= createRateLimiter({ store: createDbStore(getDb) }));
/** Tests replace the limiter (null restores the database-backed one). */
export const setQueueLimiter = (value) => { limiter = value ?? null; };

function readLimitConfig(limitEnv, windowEnv, defaults) {
  const limit = Number(limitEnv);
  const windowSeconds = Number(windowEnv);
  return {
    limit: Number.isInteger(limit) && limit > 0 ? limit : defaults.limit,
    windowMs: (Number.isInteger(windowSeconds) && windowSeconds > 0 ? windowSeconds : defaults.windowSeconds) * 1000,
  };
}

export function queueRateLimits(env = process.env) {
  return readLimitConfig(env.QUEUE_TICKET_RATE_LIMIT, env.QUEUE_TICKET_RATE_WINDOW_SECONDS, QUEUE_RATE_DEFAULTS);
}

export function publicReadRateLimits(env = process.env) {
  return readLimitConfig(env.QUEUE_PUBLIC_READ_RATE_LIMIT, env.QUEUE_PUBLIC_READ_RATE_WINDOW_SECONDS, PUBLIC_READ_RATE_DEFAULTS);
}

export function publicCancelRateLimits(env = process.env) {
  return readLimitConfig(env.QUEUE_PUBLIC_CANCEL_RATE_LIMIT, env.QUEUE_PUBLIC_CANCEL_RATE_WINDOW_SECONDS, PUBLIC_CANCEL_RATE_DEFAULTS);
}

async function checkLimit(key, limits, message, correlationId) {
  const result = await current().check(key, limits);
  if (result.allowed) return null;
  return new Response(JSON.stringify(buildErrorBody({ code: 'RATE_LIMITED', message, correlationId })), {
    status: 429,
    headers: { 'content-type': 'application/json; charset=utf-8', 'retry-after': String(result.retryAfterSeconds), 'cache-control': 'no-store' },
  });
}

/** null when allowed, else a ready 429 (Retry-After, no-store). Counts this request. */
export async function limitTicketRequest(request, correlationId, env = process.env) {
  return checkLimit(`queue:issue:${clientIp(request) ?? 'unknown'}`, queueRateLimits(env), RATE_LIMITED, correlationId);
}

/** null when allowed, else a ready 429 for public active-ticket status checks. */
export async function limitPublicQueueRead(request, correlationId, env = process.env) {
  return checkLimit(
    `queue:public-read:${clientIp(request) ?? 'unknown'}`,
    publicReadRateLimits(env),
    'Too many requests. Please wait a moment and try again.',
    correlationId,
  );
}

/** null when allowed, else a ready 429 for public client ticket cancellation requests. */
export async function limitPublicQueueCancel(request, correlationId, env = process.env) {
  return checkLimit(
    `queue:public-cancel:${clientIp(request) ?? 'unknown'}`,
    publicCancelRateLimits(env),
    'Too many cancellation requests were sent from this device. Please wait a moment and try again.',
    correlationId,
  );
}
