// CSV export of a report (CC029 AC4, J-02): UTF-8 with a byte-order mark so Excel reads accents correctly, one row per service
// plus a total row, dates as MM/DD/YYYY. Text cells that could be read as a formula are prefixed with an apostrophe.
export const BOM = '﻿';

import { toManilaDate } from 'ccms-shared';
import { manilaDate, sectionLines, transactionExportSections } from 'ccms-shared/report-tables';
import { officeExportTitle, usDate } from './report-text.js';

export { usDate };

export function reportFilename(report, extension = 'csv') {
  const office = String(report.office_name ?? 'Office').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 100) || 'Office';
  const [year, month, day] = toManilaDate(report.generated_at ?? new Date()).split('-');
  return `CCCMS_Report_${office}_${month}${day}${year}.${extension}`;
}
export const reportCsvFilename = (report) => reportFilename(report, 'csv');

const PERIOD_LABEL = { weekly: 'Weekly', monthly: 'Monthly', half_year: 'Half-year', annual: 'Annual', custom: 'Custom' };
const STATUS_LABEL = { PREVIEW: 'Unsaved preview', DRAFT: 'Draft', SAVED: 'Saved', PUBLISHED: 'Published', SUPERSEDED: 'Superseded' };

export function cell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && (/^[=+\-@\t\r]/.test(text) || /^[\s\uFEFF]+[=+\-@]/.test(text))) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Keep the full Charter name verbatim; a missing name must never fall back to a code or ID. */
const displayName = (value, kind) => typeof value === 'string' && value.trim() ? value : `${kind} name unavailable (historical record)`;

export const HEAD = [
  'Office', 'Period', 'From', 'To', 'Version', 'Status', 'Service', 'Received', 'On time', 'Late (including closed automatically)',
  'Closed automatically', '% finished on time', 'Finished early', '% finished early', 'Cancelled', 'Auto-closed (unclaimed)', 'Pending now', 'Not in registry', 'Past transactions recorded', 'Started outside hours',
  'Average processing time (working minutes)', 'Typical processing time (working minutes)', 'Processing time for 90% of transactions (working minutes)',
  // CC040: separate from compliance. Empty in a report generated before CC040 (its frozen figures have no queue_wait).
  'Queue waits measured', 'Average queue wait (minutes)', 'Published by', 'Published at',
];

export function row(report, label, b) {
  const r = b.results ?? {};
  return [
    // A Whole Office report has no office of its own: each service row names its own office, the total row says Whole Office.
    displayName(report.office_name ?? (report.office_id !== null ? null : (b.office_name ?? (label === 'Total (all services)' ? 'All Offices' : null))), 'Office'), PERIOD_LABEL[report.period_type] ?? 'Period not recorded', usDate(report.from), usDate(report.to), report.version,
    STATUS_LABEL[report.status] ?? 'Status not recorded', label, b.received, r.on_time, r.late_total, r.late_auto_closed, r.on_time_rate, b.finished_early?.count, b.finished_early?.percent,
    b.cancelled, b.auto_closed, b.pending?.count, b.not_in_registry, b.backdated, b.started_outside_hours,
    b.time?.average_minutes, b.time?.median_minutes, b.time?.p90_minutes,
    b.queue_wait?.measured, b.queue_wait?.average_minutes, report.published_by_name, report.published_at,
  ];
}

/** The header and one row per service plus the total row, as plain values (shared by the CSV, Excel and Word exports). */
export function reportTable(report) {
  const figures = report.figures ?? {};
  const services = figures.services ?? [];
  const rows = [...services.map((s) => row(report, displayName(s.service_name, 'Service'), s)), row(report, 'Total (all services)', figures.total ?? {})];
  if (!Object.hasOwn(figures, 'ratings')) return { head: HEAD, rows };
  const ratings = figures.ratings;
  const byService = new Map((ratings?.items ?? []).map((r) => [r.service_id, r]));
  const head = [...HEAD, 'Date created', 'Rating responses', 'Average rating (/5)'];
  return { head, rows: rows.map((values, i) => {
    const rating = byService.get(services[i]?.service_id);
    const total = i === services.length;
    return [...values, manilaDate(report.generated_at), ratings ? (total ? ratings.total_count : rating?.count ?? 0) : null, total ? ratings?.average : rating?.average];
  }) };
}

/** `report` is the DTO of reports.js (from/to as YYYY-MM-DD). */
export function reportToCsv(report) {
  const sections = transactionExportSections(report, true);
  if (sections) {
    const lines = [...officeExportTitle(report), ...sectionLines(sections).map((line) => line.values)];
    if (report.figures.basis) lines.push([], [report.figures.basis]);
    return encodeCsv(lines);
  }
  const { head, rows } = reportTable(report);
  return encodeCsv([head, ...rows]);
}

function encodeCsv(lines) {
  return BOM + lines.map((line) => line.map(cell).join(',')).join('\r\n') + '\r\n';
}
