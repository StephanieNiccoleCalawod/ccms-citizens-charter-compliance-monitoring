import { AppError, ROLES, requirePermission, route } from 'ccms-shared';

export const dynamic = 'force-dynamic';
const canCorrect = requirePermission([ROLES.OFFICE_HEAD]);

// A report has two states only, Draft and Published (role rules). A published report is not replaced by a new version any more, so
// this route no longer starts one. Reports already marked SUPERSEDED before this change stay readable; nothing is deleted or changed.
export const POST = route(async (request) => {
  await canCorrect(request);
  throw new AppError(410, 'REPORT_CORRECTION_DISABLED', 'A published report cannot be replaced with a new version. A report is either Draft or Published.');
});
