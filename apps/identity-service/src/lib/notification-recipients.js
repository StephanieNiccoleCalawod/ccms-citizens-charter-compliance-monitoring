import { Errors, ROLES, emailEnabledMap } from 'ccms-shared';
import { In } from 'typeorm';
import { Account, NotificationPreference } from './entities/index.js';

// REV-06: who a sending service may email. Read-only, service key only (never through the gateway). It answers who exists, is active
// and is not an Executive, with their address and the email choice per notice type. It does NOT decide who should get a given notice:
// each sending service applies its own bell visibility rules first (an enabled choice alone grants nothing).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ELIGIBLE_ROLES = [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]; // the Executive never gets notice email
const ROLE_ORDER = { [ROLES.SUPER_ADMIN]: 0, [ROLES.OFFICE_HEAD]: 1, [ROLES.OFFICE_STAFF]: 2 };

const bad = (message) => Errors.badRequest(message, null, 'BAD_RECIPIENT_QUERY');

/** Exactly one mode per request: account_id, or office_id (with include_super_admin only on the office mode). */
export function parseRecipientQuery(searchParams) {
  const accountId = searchParams.get('account_id');
  const officeId = searchParams.get('office_id');
  const includeRaw = searchParams.get('include_super_admin');
  if ((accountId === null) === (officeId === null)) throw bad('Use exactly one of account_id or office_id.');
  if (includeRaw !== null && !['true', 'false'].includes(includeRaw)) throw bad('include_super_admin must be true or false.');
  if (accountId !== null && includeRaw !== null) throw bad('include_super_admin only goes with office_id.');
  return accountId !== null
    ? { mode: 'account', id: accountId.trim().toLowerCase() }
    : { mode: 'office', id: officeId.trim().toLowerCase(), includeSuperAdmin: includeRaw === 'true' };
}

export async function findRecipients(db, query) {
  if (!UUID_RE.test(query.id)) return []; // a malformed id answers like an unknown one: nobody
  const repository = db.getRepository(Account);
  let accounts;
  if (query.mode === 'account') {
    accounts = await repository.find({ where: { accountId: query.id, isActive: true, roleKey: In(ELIGIBLE_ROLES) } });
  } else {
    accounts = await repository.find({ where: { officeId: query.id, isActive: true, roleKey: In([ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]) } });
    if (query.includeSuperAdmin) accounts.push(...(await repository.find({ where: { isActive: true, roleKey: ROLES.SUPER_ADMIN } })));
  }
  if (!accounts.length) return [];
  const rows = await db.getRepository(NotificationPreference).find({ where: { accountId: In(accounts.map((a) => a.accountId)) } });
  const byAccount = new Map();
  for (const row of rows) byAccount.set(row.accountId, [...(byAccount.get(row.accountId) ?? []), row]);
  return accounts
    .sort((a, b) => ROLE_ORDER[a.roleKey] - ROLE_ORDER[b.roleKey] || a.accountId.localeCompare(b.accountId))
    .map((account) => ({
      account_id: account.accountId,
      role: account.roleKey,
      office_id: account.officeId ?? null,
      email: account.email?.trim() || null,
      email_enabled: emailEnabledMap(byAccount.get(account.accountId) ?? []),
    }));
}
