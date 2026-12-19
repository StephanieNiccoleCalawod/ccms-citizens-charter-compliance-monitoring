import { createHash } from 'node:crypto';
import { requireCronSecret } from './cron.js';
import { json, route } from './http.js';
import { Errors } from './errors.js';

// Operator-only mailbox verification. Disabled without a short-lived deployment setting.
// The request supplies no address, identity, content, links or delivery key. Test messages
// contain no live records. A duplicate invocation uses the same provider idempotency keys.
export function noticeMailboxCheck(types, lookup, getTransport) {
  return route(async (request) => {
    const config = JSON.parse(process.env.NOTICE_EMAIL_CHECK || 'null');
    const remaining = Date.parse(config?.expires) - Date.now();
    if (!(remaining > 0 && remaining <= 6 * 3600000) || !config.token) throw Errors.notFound('Not found');
    requireCronSecret(request, config.token);
    const [person] = await lookup({ accountId: config.accountId });
    if (!person?.email || person.account_id !== config.accountId ||
        createHash('sha256').update(person.email.trim().toLowerCase()).digest('hex') !== config.digest) {
      throw Errors.forbidden();
    }
    const transport = getTransport();
    if (!transport.configured || transport.provider !== 'resend') throw Errors.unavailable('Delivery unavailable');
    const link = new URL('/settings/notifications', process.env.PUBLIC_BASE_URL).href;
    const accepted = [];
    for (const type of types) {
      if (person.email_enabled?.[type] !== true) continue;
      const label = type === 'TIME_80' ? '80% of processing time used' : type.toLowerCase().replaceAll('_', ' ');
      await transport.send({ to: person.email, subject: '[Test] CCMS: ' + label,
        text: 'This is a CCMS email delivery test for “' + label + '”. No action is required.\n\nManage your notifications: ' + link,
        idempotencyKey: 'ccms-mail-check:' + config.expires + ':' + type });
      accepted.push(type);
    }
    return json({ accepted }, 200, { 'cache-control': 'no-store' });
  });
}
