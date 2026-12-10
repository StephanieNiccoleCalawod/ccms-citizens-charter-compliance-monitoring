import { Errors } from 'ccms-shared';
import { requestedReportFormat } from 'ccms-shared/report-formats';

// An opt-in staging switch exposes previews through the existing role-checked endpoints.
export const formatPreviewsEnabled = () => process.env.REPORT_FORMAT_PREVIEWS === 'true';

// Generate alternate formats only through an enabled preview. Saving uses the format in that server snapshot.
export function validateAvailableReportFormat(body, { enableDetailed = false } = {}) {
  if (body?.reportFormat !== undefined && body?.report_format !== undefined && body.reportFormat !== body.report_format) {
    throw Errors.validation('Choose a valid report format.', { reportFormat: 'Choose a valid report format.' });
  }
  const value = body?.reportFormat !== undefined ? body.reportFormat : body?.report_format;
  const format = requestedReportFormat(value);
  if (!format) throw Errors.validation('Choose a valid report format.', { reportFormat: 'Choose a valid report format.' });
  if (format !== 'summary' && !enableDetailed) throw Errors.validation('This report format is not available yet.', { reportFormat: 'This report format is not available yet.' });
  return format;
}

export function assertSnapshotCurrent(body, figures) {
  if (Object.hasOwn(body, 'expectedSnapshotId') && body.expectedSnapshotId !== (figures?.snapshot_id ?? null)) {
    throw Errors.conflict('This draft was updated. Reopen it to review the latest figures before publishing.', 'REPORT_SNAPSHOT_CHANGED');
  }
}
