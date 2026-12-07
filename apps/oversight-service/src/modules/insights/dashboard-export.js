import { ROLES, toManilaDate } from 'ccms-shared';

const EXPORT_ROLES = new Set([ROLES.SUPER_ADMIN, ROLES.EXECUTIVE, ROLES.OFFICE_HEAD]);
const PULSE = ['open_now', 'oldest_open_age_minutes', 'completed_today', 'received_today', 'on_time_rate', 'previous_on_time_rate', 'results', 'previous_results'];
const SERVICE = ['completed', 'judged', 'on_time', 'on_time_rate', 'late', 'late_rate', 'early', 'early_rate', 'average_early_margin_minutes', 'measured', 'average_minutes', 'median_minutes', 'p90_minutes', 'too_few'];
const CHARTER = ['completed', 'late', 'late_rate', 'limit_minutes', 'median_minutes', 'p90_minutes', 'p90_share_of_limit'];
const label = (key) => key.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
// Quote every cell and prevent spreadsheet formula interpretation of textual identifiers.
const csvCell = (value) => {
  let text = value == null ? '' : String(value);
  if (typeof value === 'string' && /^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};

/** DEF-15: a projection of the response being displayed. No database, second query, or KPI recalculation. */
export function withDashboardExport(overview, actor) {
  if (!EXPORT_ROLES.has(actor.role)) return overview;
  const rows = [];
  const add = (section, path, metric, value, dimensions = {}) => {
    if (value !== null && typeof value !== 'boolean' && !(typeof value === 'number' && Number.isFinite(value))) return;
    rows.push({ section, office_id: dimensions.office_id ?? overview.scope.office_id ?? null,
      service_id: dimensions.service_id ?? overview.scope.service_id ?? null, period: dimensions.period ?? overview.period,
      metric, value, source_path: path });
  };
  for (const key of PULSE) add('Overview', `pulse.${key}`, label(key), overview.pulse[key]);
  for (const [i, item] of overview.pulse.trend.entries()) add('Compliance trend', `pulse.trend.${i}.value`, 'On time rate', item.value, { period: item.period });
  for (const [i, item] of overview.service_performance.entries()) {
    for (const key of SERVICE) add('Service performance', `service_performance.${i}.${key}`, label(key), item[key], item);
  }
  for (const [i, item] of overview.heatmap.entries()) {
    for (const key of ['completed', 'late', 'late_rate', 'too_few']) add('Service late rates', `heatmap.${i}.${key}`, label(key), item[key], item);
  }
  for (const [i, item] of overview.compliance_heatmap.rows.entries()) {
    for (const [j, cell] of item.cells.entries()) add('Office compliance', `compliance_heatmap.rows.${i}.cells.${j}.value`, 'On time rate', cell.value, { office_id: item.office_id, period: cell.period });
  }
  for (const [i, item] of overview.charter.services.entries()) {
    for (const key of CHARTER) add('Standard comparison', `charter.services.${i}.${key}`, label(key), item[key], item);
  }
  // Only numeric, explicitly listed fields above leave in the export: no contact data, names, reasons or raw records.
  const generatedDate = toManilaDate(overview.generated_at);
  const stamp = generatedDate.slice(5, 7) + generatedDate.slice(8, 10) + generatedDate.slice(0, 4);
  const scopeName = overview.scope.office_id ?? 'campus';
  const filename = `dashboard-${scopeName}-${overview.from}-${overview.to}-${stamp}`;
  const csv = [
    ['Dashboard export', overview.scope.kind, overview.scope.office_id ?? '', overview.scope.service_id ?? '', overview.from, overview.to],
    ['Generated at', overview.generated_at, 'Sample transactions', 'Included, as on the dashboard'],
    ['Section', 'Office', 'Service', 'Period', 'Metric', 'Value'],
    ...rows.map((r) => [r.section, r.office_id, r.service_id, r.period, r.metric, r.value]),
  ].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  return { ...overview, dashboard_export: {
    filename_base: filename, orientation: 'portrait', generated_at: overview.generated_at,
    from: overview.from, to: overview.to, period: overview.period, period_label: overview.period_label ?? null,
    scope: { ...overview.scope }, sample_data: 'included', rows, csv,
  } };
}
