// UAT-08 / report-table handoff (December 4, 2026): Word export of an Office Report. Portrait, with the official PUP Quezon City
// letterhead and footer on every page, and the same seven-column table as the screen and the printed page: both come from
// ccms-shared/report-tables, so the columns, row order, values, missing-value markers and total row are identical. The page
// layout is the shared Word layout (ccms-shared/report-docx), the same one the Report by Person and Transaction Report use.
import * as docx from 'docx';
import { buildReportDocument } from 'ccms-shared/report-docx';
import { isWholeOffice, officeRatingSection, officeReportScope, officeReportTable, transactionExportSections } from 'ccms-shared/report-tables';

export { officeReportScope };
import { REPORT_NOTES, REPORT_TITLE, officeExportFacts } from './report-text.js';

export const DOCX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** The Word document's content, separate from the packing so it can be checked without unzipping a file. */
export function officeReportDocxSpec(report) {
  const sections = transactionExportSections(report, true);
  const table = sections ? null : officeReportTable(report);
  const includeRatings = !sections && Object.hasOwn(report.figures ?? {}, 'ratings');
  return {
    title: REPORT_TITLE,
    subtitle: officeReportScope(report),
    documentTitle: `${REPORT_TITLE} - ${officeReportScope(report)}`,
    facts: officeExportFacts(report),
    notices: [
      report.status === 'DRAFT' ? 'Draft: the figures are not official until the report is published.' : null,
      report.supersede_reason ? `Reason for this version: ${report.supersede_reason}` : null,
    ],
    table,
    landscape: Boolean(sections),
    sections: sections ?? (includeRatings ? [{ table }, officeRatingSection(report)] : null),
    notes: [...(sections ? [] : REPORT_NOTES), ...(report.figures?.basis ? [report.figures.basis] : [])],
    // The same signature block as the printed page: a Whole Office report is prepared by the Super Admin.
    signature: { preparedBy: isWholeOffice(report) ? 'Super Admin' : 'Office Head', notedBy: '' },
  };
}

/** @returns {Promise<Buffer>} */
export async function reportToDocx(report) {
  return docx.Packer.toBuffer(buildReportDocument(docx, officeReportDocxSpec(report)));
}
