import { Errors, NOTICE_TYPE_LIST, emailEnabledMap, isNoticeType } from 'ccms-shared';
import { NotificationPreference } from './entities/index.js';

// REV-06: each person's email choice per notice type. A missing row means ON (the default). Only the caller's own choices are read or
// written here; the recipient lookup (notification-recipients.js) reads them for the sending services.

/** The caller's choices as { TYPE: true|false } for all ten types. */
export async function readPreferences(db, accountId) {
  const rows = await db.getRepository(NotificationPreference).find({ where: { accountId } });
  return emailEnabledMap(rows);
}

function parseChanges(body) {
  const changes = body?.email_enabled;
  const fail = (message) => Errors.validation('Please correct the highlighted fields', { email_enabled: message });
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw fail('Send email_enabled as an object of notice type to true or false.');
  const entries = Object.entries(changes);
  if (!entries.length) throw fail('Send at least one notice type.');
  const unknown = entries.map(([type]) => type).filter((type) => !isNoticeType(type));
  if (unknown.length) throw fail(`Unknown notice type: ${unknown.join(', ')}. Use one of ${NOTICE_TYPE_LIST.join(', ')}.`);
  if (entries.some(([, value]) => typeof value !== 'boolean')) throw fail('Each value must be true or false.');
  const extra = Object.keys(body).filter((key) => key !== 'email_enabled');
  if (extra.length) throw Errors.validation('Please correct the highlighted fields', { [extra[0]]: 'Unknown field.' });
  return entries;
}

/** PUT: change some types (the others stay as they are); answers all ten after the change. */
export async function updatePreferences(db, user, body) {
  const entries = parseChanges(body);
  await db.transaction(async (manager) => {
    for (const [noticeType, emailEnabled] of entries) {
      await manager.query(
        `INSERT INTO notification_preferences (account_id, notice_type, email_enabled, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (account_id, notice_type) DO UPDATE SET email_enabled = EXCLUDED.email_enabled, updated_at = now()`,
        [user.id, noticeType, emailEnabled],
      );
    }
  });
  return { email_enabled: await readPreferences(db, user.id) };
}
