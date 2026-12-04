import { ROLES, json, recordAudit, requirePermission, route, toManilaDate } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';
import { kickOutbox } from '../../../../lib/outbox.js';
import { listRegistryDirectory, parseDirectoryQuery } from '../../../../modules/registry/directory.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const canBrowse = requirePermission([ROLES.SUPER_ADMIN]);

export const GET = route(async request => {
  // Check the role before reading either parameters or database records.
  const actor = await canBrowse(request);
  const filters = parseDirectoryQuery(new URL(request.url).searchParams);
  const db = await getDb();
  const result = await listRegistryDirectory(db, filters, { today: toManilaDate(new Date()) });
  await recordAudit(db.manager, {
    actor, action: 'REGISTRY_DIRECTORY_VIEWED', entityType: 'registry_directory',
    after: { result_count: result.items.length, page: result.page },
  });
  kickOutbox();
  return json(result, 200, { 'cache-control': 'no-store, private' });
});
