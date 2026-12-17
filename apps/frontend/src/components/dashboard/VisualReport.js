'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  dashboardComplianceHeatmap,
  dashboardKeyInsights,
  dashboardKpis,
  dashboardLateRisk,
  dashboardTrendPulse,
  fetchOfficeModels,
} from '../../lib/api/analytics.js';
import { getCachedOffices, getCachedServices } from '../../lib/api/catalogue.js';
import { getInsightsOverview } from '../../lib/api/insights.js';
import { getKpis } from '../../lib/api/kpis.js';
import { getRatingSummary } from '../../lib/api/ratings.js';
import { ROLE_LABELS } from '../../lib/auth/permissions.js';
import { BRAND } from '../../lib/constants/brand.js';
import { insightsScope } from '../../lib/ui/analytics.js';
import { formatDateRange, formatDateTime } from '../../lib/ui/date-format.js';
import { PERIODS, currentHalfYearRange } from '../../lib/ui/insights.js';
import { failureMessage } from '../../lib/ui/kpi-home.js';
import { reconcileServiceSelection, serviceFilterOptions } from '../../lib/ui/service-performance.js';
import { periodSummary, termPeriodText } from '../../lib/ui/term-period.js';
import {
  COMPUTATION_NOTES,
  VISUAL_REPORT_TITLE,
  generatedByText,
  isCampusReportRole,
  reportOfficeText,
  reportServiceText,
  visualReportFileTitle,
} from '../../lib/ui/visual-report.js';
import { DataTable as FiguresTable } from '../charts/ChartCard.js';
import StatusBanner from '../feedback/StatusBanner.js';
import { useTerms } from '../forms/TermPeriodOptions.js';
import ReportPrintLayout from '../reports/ReportPrintLayout.js';
import SignatureLines from '../reports/SignatureLines.js';
import BrandMark from '../ui/BrandMark.js';
import ClientSatisfactionPanel from './ClientSatisfactionPanel.js';
import ComplianceHeatmap from './ComplianceHeatmap.js';
import ComplianceKpiGrid from './ComplianceKpiGrid.js';
import ComplianceTrendChart from './ComplianceTrendChart.js';
import KeyInsightsPanel from './KeyInsightsPanel.js';
import LateRiskPanel from './LateRiskPanel.js';
import PersistentKpiRow from './office-head/PersistentKpiRow.js';

// Each block keeps whole on one page; a chart is never cut across pages. Buttons (Chart/Table toggles, "How is this
// calculated?") are already hidden by ReportPrintLayout. The width is fixed so the charts are drawn once, at the width
// they print at, and are not squeezed or redrawn when the browser lays out the printed page.
const PRINT_RULES = `
  .visual-report-block { break-inside: avoid; page-break-inside: avoid; }
  .visual-report-break { break-before: page; page-break-before: always; }
  .visual-report a { color: inherit; text-decoration: none; }
`;

function Block({ title, testId, children, breakBefore = false }) {
  return (
    <section className={`visual-report-block space-y-2 ${breakBefore ? 'visual-report-break' : ''}`.trim()} aria-label={title} data-testid={testId}>
      {children}
    </section>
  );
}

/** The figures of a chart as a small table under it (the chart card's own "Table" view), so print still reads in black and white. */
function FigureTable({ caption, headings, rows, testId }) {
  if (!rows.length) return null;
  const columns = headings.map((label, i) => ({ key: `c${i}`, label, align: i === 0 ? undefined : 'right' }));
  const data = rows.map((cells) => Object.fromEntries(cells.map((cell, i) => [`c${i}`, cell])));
  return <div className="mt-2" data-testid={testId}><FiguresTable caption={caption} columns={columns} rows={data} /></div>;
}

const pct = (v) => (v === null || v === undefined ? '-' : `${v}%`);

/**
 * REV-01: the Dashboard as a print-ready report (A4 landscape) for the same filters. It reads the same answers as the
 * Dashboard (insights overview, the office's risk and forecast models, ratings and, for the Office Head, the office
 * totals) and draws them with the same components. Role scope is the Dashboard's: the Office Head's own office, the
 * campus (or one chosen office) for Super Admin and Executive. Nothing is added that the Dashboard does not show.
 */
export default function VisualReport({ user, query }) {
  const scope = useMemo(() => insightsScope({ role: user.role, officeId: user.officeId }), [user.role, user.officeId]);
  const campusRole = isCampusReportRole(user.role) && scope.kind === 'campus';
  const officeHead = !campusRole;
  const { period, officeId: queryOffice, serviceId: queryService } = query;
  const periodRange = useMemo(() => (period === 'half_year' ? currentHalfYearRange() : {}), [period]);
  const termState = useTerms();

  const [catalogue, setCatalogue] = useState({ loaded: false, offices: [], services: [] });
  const [state, setState] = useState({ status: 'loading', overview: null, models: null, ratings: [], totals: null, totalsError: '', error: '', generatedAt: null });

  const selectedOffice = campusRole ? queryOffice : '';
  const modelOffice = campusRole ? queryOffice : (scope.officeId ?? '');
  // The Service filter is the Dashboard's: a service that is not offered in this office scope falls back to "All services".
  const serviceOptions = useMemo(() => serviceFilterOptions(catalogue.services, modelOffice), [catalogue.services, modelOffice]);
  const serviceId = catalogue.loaded ? reconcileServiceSelection(queryService, serviceOptions) : null;

  useEffect(() => {
    if (!scope.ok) return undefined;
    let live = true;
    Promise.allSettled([getCachedOffices(), getCachedServices()]).then(([o, s]) => {
      if (!live) return;
      setCatalogue({
        loaded: true,
        offices: o.status === 'fulfilled' ? (o.value ?? []).filter((item) => item.is_active !== false) : [],
        services: s.status === 'fulfilled' ? (s.value ?? []).filter((item) => item.is_active !== false) : [],
      });
    });
    return () => { live = false; };
  }, [scope.ok]);

  useEffect(() => {
    if (!scope.ok || serviceId === null) return undefined;
    let live = true;
    (async () => {
      try {
        // The same requests, with the same arguments, as DashboardAnalytics / OfficeHeadDashboard make for these filters.
        const [overview, models, totals] = await Promise.all([
          getInsightsOverview({ period, ...periodRange, officeId: selectedOffice, serviceId }),
          modelOffice ? fetchOfficeModels(modelOffice) : Promise.resolve({ lateRisk: { state: 'pick', value: null, message: '' }, forecast: { state: 'pick', value: null, message: '' } }),
          officeHead
            ? getKpis({ period, ...periodRange, officeId: user.officeId, serviceId: serviceId || undefined, groupBy: 'total' }).then((data) => ({ data, error: '' }), (failure) => ({ data: null, error: failureMessage(failure) }))
            : Promise.resolve({ data: null, error: '' }),
        ]);
        const ratings = overview?.from && overview?.to
          ? await getRatingSummary(officeHead ? { from: overview.from, to: overview.to } : { officeId: selectedOffice || undefined, from: overview.from, to: overview.to }).then((d) => d?.items ?? [], () => [])
          : [];
        if (live) setState({ status: 'ready', overview, models, ratings, totals: totals.data, totalsError: totals.error, error: '', generatedAt: new Date().toISOString() });
      } catch (err) {
        if (live) setState((s) => ({ ...s, status: 'error', error: err?.message || 'The report could not be generated right now. Please try again.' }));
      }
    })();
    return () => { live = false; };
  }, [scope.ok, period, periodRange, selectedOffice, modelOffice, serviceId, officeHead, user.officeId]);

  const names = useMemo(() => ({
    offices: Object.fromEntries(catalogue.offices.map((o) => [o.office_id, o.office_name])),
    services: Object.fromEntries(catalogue.services.map((s) => [s.service_id, s.service_name])),
  }), [catalogue]);
  const effectiveScope = useMemo(() => (
    scope.kind === 'office' ? scope : selectedOffice ? { ok: true, kind: 'office', officeId: selectedOffice } : { ok: true, kind: 'campus', officeId: null }
  ), [scope, selectedOffice]);

  const { overview, models } = state;
  const lateRisk = useMemo(() => models?.lateRisk ?? { state: 'idle', value: null, message: '' }, [models]);
  const forecast = useMemo(() => models?.forecast ?? { state: 'idle', value: null, message: '' }, [models]);
  const kpis = useMemo(() => dashboardKpis({ overview, lateRisk }), [overview, lateRisk]);
  const trendPulse = useMemo(() => dashboardTrendPulse(overview), [overview]);
  const lateRiskView = useMemo(() => dashboardLateRisk({ lateRisk, officeName: names.offices[modelOffice] ?? '' }), [lateRisk, names, modelOffice]);
  const insightItems = useMemo(() => dashboardKeyInsights({ overview, forecast, lateRisk, names, modelOffice }), [overview, forecast, lateRisk, names, modelOffice]);
  const heatmapView = useMemo(() => dashboardComplianceHeatmap({ overview, scope: effectiveScope, offices: catalogue.offices, names }), [overview, effectiveScope, catalogue.offices, names]);

  const officeText = officeHead ? (names.offices[user.officeId] || 'Your office') : reportOfficeText({ officeId: selectedOffice, names });
  const serviceText = reportServiceText({ serviceId: serviceId ?? '', names });
  const periodInfo = periodSummary(period, { terms: termState.terms, presets: PERIODS });
  const termText = termPeriodText(period, termState.terms);
  const rangeText = termText
    ? periodInfo.range
    : (periodRange.from && periodRange.to ? formatDateRange(periodRange.from, periodRange.to) : formatDateRange(overview?.from, overview?.to));
  const periodText = [periodInfo.short || periodInfo.full || period, rangeText].filter(Boolean).join(', ');
  const generatedText = state.generatedAt ? formatDateTime(state.generatedAt) : '';

  useEffect(() => {
    if (state.status !== 'ready') return undefined;
    const previous = document.title;
    document.title = visualReportFileTitle({ officeText, periodText: rangeText, generatedAt: generatedText });
    return () => { document.title = previous; };
  }, [state.status, officeText, rangeText, generatedText]);

  if (!scope.ok) return <StatusBanner variant="warning" message="Your account has no office assigned, so there is no report to show. Ask a Super Admin to assign your office." />;
  if (state.status === 'error') return <StatusBanner variant="error" message={state.error} />;
  if (state.status !== 'ready') return <p className="text-sm text-slate-600" role="status" aria-busy="true">Preparing the visual report from the dashboard figures…</p>;

  const trend = trendPulse?.trend ?? [];
  const latestHeatPeriod = heatmapView.periods.at(-1);
  const heatRows = heatmapView.rows.map((row) => [row.officeName, ...heatmapView.periods.map((p) => pct(row.cells.find((c) => c.period === p.key)?.value ?? null))]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden" data-testid="visual-report-toolbar">
        <p className="text-sm text-slate-600">This is the Dashboard for the filters below, ready to print. Choose <strong>Save as PDF</strong> in the print window to download it.</p>
        <div className="flex gap-2">
          <Link href="/" className="btn-secondary">Back to dashboard</Link>
          <button type="button" className="btn-primary" onClick={() => window.print()} data-testid="visual-report-print">Print / Save as PDF</button>
        </div>
      </div>

      <ReportPrintLayout landscape />
      <style media="print">{PRINT_RULES}</style>

      <div className="overflow-x-auto print:overflow-visible">
        <article className="report-print-area visual-report mx-auto w-[1040px] space-y-5 bg-white p-6 print:p-0" data-testid="visual-report">
          <header className="visual-report-block flex items-start gap-4 border-b border-slate-300 pb-3" data-testid="visual-report-header">
            <BrandMark size={48} />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-500">{BRAND.campus} · {BRAND.system} - {BRAND.fullName}</p>
              <h1 className="text-xl font-bold text-slate-900">{VISUAL_REPORT_TITLE}</h1>
              <dl className="mt-1 grid grid-cols-2 gap-x-6 gap-y-0.5 text-sm">
                <div><dt className="inline font-semibold">Office: </dt><dd className="inline" data-testid="visual-report-office">{officeText}</dd></div>
                <div><dt className="inline font-semibold">Period: </dt><dd className="inline" data-testid="visual-report-period">{periodText}</dd></div>
                <div><dt className="inline font-semibold">Service: </dt><dd className="inline">{serviceText}</dd></div>
                <div><dt className="inline font-semibold">Generated: </dt><dd className="inline">{generatedText} (Philippine time)</dd></div>
                <div className="col-span-2"><dt className="inline font-semibold">Generated by: </dt><dd className="inline" data-testid="visual-report-generated-by">{generatedByText(user, ROLE_LABELS)}</dd></div>
              </dl>
            </div>
          </header>

          <Block title="Key figures" testId="visual-report-kpis">
            {officeHead
              ? (state.totalsError ? <StatusBanner variant="error" message={state.totalsError} /> : <PersistentKpiRow totals={state.totals} loading={false} periodLabel={rangeText} />)
              : <ComplianceKpiGrid kpis={kpis} />}
          </Block>

          <Block title="On-time rate by month" testId="visual-report-trend">
            <ComplianceTrendChart pulse={trendPulse} />
            <FigureTable caption="On-time rate by month (figures)" headings={['Month', 'On-time rate']} rows={trend.map((p) => [p.label, pct(p.value)])} testId="visual-report-trend-table" />
          </Block>

          <Block title="On-time rate by office" testId="visual-report-heatmap" breakBefore>
            <ComplianceHeatmap heatmap={heatmapView} scope={effectiveScope} />
            {latestHeatPeriod ? (
              <FigureTable caption="On-time rate by office and month (figures)" headings={['Office', ...heatmapView.periods.map((p) => p.label)]} rows={heatRows} testId="visual-report-heatmap-table" />
            ) : null}
          </Block>

          <Block title="Client satisfaction" testId="visual-report-satisfaction">
            <ClientSatisfactionPanel ratings={state.ratings} names={names} scope={effectiveScope} paginate={false} />
          </Block>

          <Block title="Deadline risk and key insights" testId="visual-report-risk" breakBefore>
            <div className="grid grid-cols-2 items-start gap-4">
              <LateRiskPanel lateRisk={lateRiskView} actionHref={null} />
              <KeyInsightsPanel insights={insightItems} />
            </div>
          </Block>

          <Block title="How these figures are computed" testId="visual-report-notes">
            <h2 className="text-base font-bold text-slate-900">How these figures are computed</h2>
            <ul className="list-disc space-y-1 pl-5 text-xs text-slate-700">
              {COMPUTATION_NOTES.map((note) => <li key={note}>{note}</li>)}
            </ul>
          </Block>

          <Block title="Signatures" testId="visual-report-signatures">
            <SignatureLines allOffices={campusRole && !selectedOffice} />
          </Block>
        </article>
      </div>
    </div>
  );
}
