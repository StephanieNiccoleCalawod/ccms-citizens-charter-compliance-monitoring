import { Errors, ROLES, json, readJson, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';
import { getSubmissionWindow, getWholeOfficeSubmissionWindow, setSubmissionWindow } from '../../../../modules/reports/submission-window.js';

export const dynamic = 'force-dynamic';
// Read: Super Admin (any office, or Whole Office), Office Head/Office Staff (their own office only - requirePermission's
// 'office' scope enforces this). Write: Super Admin (any office or Whole Office) or Office Head (their own office only);
// Office Staff never writes.
const canRead = requirePermission([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF], 'office');
const canWrite = requirePermission([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD], 'office');

// GET /reports/submission-window?office_id= | ?whole_office=true -> saved window (or uniform status for Whole Office)
export const GET = route(async (request) => {
  const params = new URL(request.url).searchParams;
  const officeId = params.get('office_id');
  const wholeOffice = params.get('whole_office') === 'true';
  if (wholeOffice) {
    const user = await canRead(request, { officeId: null });
    if (officeId) throw Errors.validation('Choose either Whole Office or one office, not both.', { office_id: 'Choose either Whole Office or one office, not both.' });
    return json(
      await getWholeOfficeSubmissionWindow(await getDb(), user, { authorization: request.headers.get('authorization') }),
      200,
      { 'cache-control': 'no-store' },
    );
  }
  if (!officeId) {
    await canRead(request);
    throw Errors.validation('Choose an office.', { office_id: 'Choose an office.' });
  }
  const user = await canRead(request, { officeId });
  return json(await getSubmissionWindow(await getDb(), user, officeId), 200, { 'cache-control': 'no-store' });
});

// PUT /reports/submission-window { officeId | wholeOffice: true, opensAt, closesAt, version } -> saved window(s). A stale single-office version is a 409.
export const PUT = route(async (request) => {
  const body = await readJson(request);
  const wholeOffice = body?.wholeOffice === true || body?.whole_office === true;
  const officeId = body?.officeId ?? body?.office_id;
  if (!wholeOffice && !officeId) {
    await canWrite(request);
    throw Errors.validation('Choose an office.', { officeId: 'Choose an office.' });
  }
  const user = await canWrite(request, { officeId: wholeOffice ? null : officeId });
  return json(
    await setSubmissionWindow(await getDb(), user, body, { authorization: request.headers.get('authorization') }),
    200,
    { 'cache-control': 'no-store' },
  );
});
