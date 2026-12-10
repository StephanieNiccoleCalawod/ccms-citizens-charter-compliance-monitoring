// Shared wire values and copy for report generation. Missing values on historical
// reports mean summary; unrecognized values must not silently change the output.
export const DEFAULT_REPORT_FORMAT = 'summary';
export const REPORT_FORMATS = Object.freeze([
  Object.freeze({ value: 'summary', label: 'Summary Report', help: 'Displays aggregated service performance and transaction totals.' }),
  Object.freeze({ value: 'detailed', label: 'Detailed Report', help: 'Displays individual transaction records and their compliance status.' }),
  Object.freeze({ value: 'combined', label: 'Summary + Detailed Report', help: 'Includes both aggregated performance and individual transaction records.' }),
]);

export function includesTransactionDetails(value) {
  return value === 'detailed' || value === 'combined';
}

export function reportFormatLabel(value) {
  return REPORT_FORMATS.find((format) => format.value === (value ?? DEFAULT_REPORT_FORMAT))?.label;
}

export function isReportFormat(value) {
  return REPORT_FORMATS.some((format) => format.value === value);
}

export function historicalReportFormat(value) {
  if (value == null) return DEFAULT_REPORT_FORMAT;
  return isReportFormat(value) ? value : null;
}

/** A missing request field defaults to summary. Explicit invalid values are rejected. */
export function requestedReportFormat(value = DEFAULT_REPORT_FORMAT) {
  return isReportFormat(value) ? value : null;
}
