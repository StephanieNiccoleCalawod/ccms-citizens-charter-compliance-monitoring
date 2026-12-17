'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { getRatingSummary } from '../../lib/api/ratings.js';
import { formatDateRange } from '../../lib/ui/date-format.js';
import { hasSatisfaction, lowRatingRows, ratedServiceCount, withSatisfactionTab } from '../../lib/ui/case-flags.js';
import { canViewInsights, insightsScope, updatedLabel } from '../../lib/ui/analytics.js';
import { PERIODS, buildDashboardTabs, currentHalfYearRange, dashboardAuditCounts } from '../../lib/ui/insights.js';
import { reconcileServiceSelection, serviceFilterOptions } from '../../lib/ui/service-performance.js';
import { useTerms } from '../forms/TermPeriodOptions.js';
import DashboardFilterPanel, { FIELD, PERIOD_FIELD, PeriodSelect } from './DashboardFilters.js';
import SearchableSelect from '../forms/SearchableSelect.js';
import { periodSummary, termPeriodText } from '../../lib/ui/term-period.js';
import { useAnalytics } from '../../lib/ui/useAnalytics.js';
import { exportRequestKey, withRequestKey } from '../../lib/ui/dashboard-export.js';
import DashboardExportMenu from './DashboardExportMenu.js';
import { visualReportHref } from '../../lib/ui/visual-report.js';
import StatusBanner from '../feedback/StatusBanner.js';
import Tabs, { tabPanelProps } from '../ui/Tabs.js';
import AboutAnalyticsPanel from './AboutAnalyticsPanel.js';
import ComplianceHeatmap from './ComplianceHeatmap.js';
import ComplianceKpiGrid from './ComplianceKpiGrid.js';
import ComplianceTrendChart from './ComplianceTrendChart.js';
import DashboardHeader from './DashboardHeader.js';
import KeyInsightsPanel from './KeyInsightsPanel.js';
import LateRiskPanel from './LateRiskPanel.js';
import RequestForecastSection from './RequestForecastSection.js';
import ServiceCharterPanel from './ServiceCharterPanel.js';
import ServicePerformancePanel from './ServicePerformancePanel.js';
import CaseFlagsPanel from './CaseFlagsPanel.js';
import ClientSatisfactionPanel from './ClientSatisfactionPanel.js';
import UnusualCasesPanel from './UnusualCasesPanel.js';

const ANCHOR_TO_TAB = Object.freeze({
  pulse: 'overview',
  'request-forecast-heading': 'overview',
  risk: 'overview',
  heatmap: 'heatmap',
  'service-heatmap': 'charter',
  charter: 'charter',
  unusual: 'unusual',
});

// The analytics half of the Dashboard. Every section sits in a grid: one column on a phone, two columns from the lg size
// with items-start so short or empty cards do not stretch to match tall neighbours.
export const TWO_COLUMNS = 'grid items-start gap-4 lg:grid-cols-2';

function Loading() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading analytics">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="card h-24 animate-pulse bg-slate-100" />)}
      </div>
      <div className={TWO_COLUMNS}>
        <div className="card h-72 animate-pulse bg-slate-100" />
        <div className="card h-72 animate-pulse bg-slate-100" />
      </div>
      <p className="text-sm text-slate-500">Loading analytics…</p>
    </div>
  );
}

/**
 * Main Dashboard analytics overview (live backend APIs only).
 * Order: DashboardHeader -> Office scope -> Period/Service filters -> 4 KPI Summary Cards -> Compliance Trend + Expected Request Volume ->
 * Deadline Risk Monitoring + Key Insights -> Office Performance Overview -> About analytics.
 */
export default function DashboardAnalytics({ user }) {
  if (!user || !canViewInsights(user.role)) return null;
  return <LiveDashboardAnalytics user={user} />;
}

function LiveDashboardAnalytics({ user }) {
  const scope = useMemo(() => insightsScope({ role: user.role, officeId: user.officeId }), [user.role, user.officeId]);
  const isCampusRole = scope.kind === 'campus';

  const [period, setPeriod] = useState('half_year');
  // Resolve the default before the first request. Other period choices keep their established server-side resolution.
  const periodRange = useMemo(() => (period === 'half_year' ? currentHalfYearRange() : {}), [period]);
  const termState = useTerms();
  const termText = termPeriodText(period, termState.terms);
  const [selectedOfficeId, setSelectedOfficeId] = useState('');
  const [selectedServiceId, setSelectedServiceId] = useState(''); // UAT-04: '' is "All services"
  const [activeTab, setActiveTab] = useState('overview');
  const [offices, setOffices] = useState([]);
  const [services, setServices] = useState([]);
  const [catalogueLoaded, setCatalogueLoaded] = useState(false);
  const [models, setModels] = useState({
    officeId: '',
    loading: false,
    lateRisk: { state: 'idle', value: null, message: '' },
    forecast: { state: 'idle', value: null, message: '' },
  });

  const modelReqSeqRef = useRef(0);
  const loadedModelOfficeRef = useRef('');
  const modelOffice = scope.kind === 'office' ? (scope.officeId ?? '') : selectedOfficeId;
  // UAT-04: the Service dropdown lists the active services of that same office scope (every active service,
  // campus-wide, before one is chosen). Derived at render time, not reset in an effect: if the office changes
  // and the previous pick no longer belongs to it, this naturally falls back to "All services" on its own.
  const serviceOptions = useMemo(() => serviceFilterOptions(services, modelOffice), [services, modelOffice]);
  const dashboardServiceOptions = useMemo(() => [{ value: '', label: 'All services' }, ...serviceOptions], [serviceOptions]);
  const activeServiceId = reconcileServiceSelection(selectedServiceId, serviceOptions);
  const modelOfficeRef = useRef(modelOffice);
  useEffect(() => {
    modelOfficeRef.current = modelOffice;
  }, [modelOffice]);

  useEffect(() => {
    if (!scope.ok) return undefined;
    let live = true;
    Promise.allSettled([getCachedOffices(), getCachedServices()]).then(([o, s]) => {
      if (!live) return;
      if (o.status === 'fulfilled') setOffices((o.value ?? []).filter((item) => item.is_active !== false));
      if (s.status === 'fulfilled') setServices((s.value ?? []).filter((item) => item.is_active !== false));
      setCatalogueLoaded(true);
    });
    return () => { live = false; };
  }, [scope.ok]);

  const loadModels = useCallback(async (targetOffice, { background = false } = {}) => {
    const seq = ++modelReqSeqRef.current;
    if (!targetOffice) {
      loadedModelOfficeRef.current = '';
      setModels({
        officeId: '',
        loading: false,
        lateRisk: { state: 'pick', value: null, message: '' },
        forecast: { state: 'pick', value: null, message: '' },
      });
      return;
    }
    loadedModelOfficeRef.current = targetOffice;
    if (!background) {
      setModels((prev) => ({
        officeId: targetOffice,
        loading: true,
        lateRisk: prev.officeId === targetOffice && prev.lateRisk.state === 'ok'
          ? prev.lateRisk
          : { state: 'loading', value: null, message: '' },
        forecast: prev.officeId === targetOffice && prev.forecast.state === 'ok'
          ? prev.forecast
          : { state: 'loading', value: null, message: '' },
      }));
    }
    const result = await fetchOfficeModels(targetOffice);
    if (seq !== modelReqSeqRef.current) return;
    setModels({
      officeId: targetOffice,
      loading: false,
      lateRisk: result.lateRisk,
      forecast: result.forecast,
    });
  }, []);

  // DEF-15: the filters of the request; the response carries the same key, so Export never labels old figures as new.
  const requestKey = exportRequestKey({ period, from: periodRange.from, to: periodRange.to, officeId: isCampusRole ? selectedOfficeId : '', serviceId: activeServiceId, scopeKind: scope.kind, scopeOfficeId: scope.officeId });
  const [{ status, data: overview, lastUpdated, refreshing, refreshError, error }] = useAnalytics({
    enabled: scope.ok,
    deps: [period, periodRange.from, periodRange.to, selectedOfficeId, selectedServiceId, scope.kind, scope.officeId],
    load: async () => {
      const requestedOffice = isCampusRole ? selectedOfficeId : '';
      const activeTarget = isCampusRole ? selectedOfficeId : (scope.officeId ?? '');
      const background = Boolean(activeTarget) && loadedModelOfficeRef.current === activeTarget;
      // The risk and forecast cards show "Choose an office" when Whole campus is active instead of defaulting to one office.
      const overviewRequest = getInsightsOverview({ period, ...periodRange, officeId: requestedOffice, serviceId: activeServiceId });
      loadModels(activeTarget, { background }).catch(() => {});
      return overviewRequest.then((data) => withRequestKey(data, requestKey));
    },
  });

  const names = useMemo(() => ({
    offices: Object.fromEntries(offices.map((o) => [o.office_id, o.office_name])),
    services: Object.fromEntries(services.map((s) => [s.service_id, s.service_name])),
  }), [offices, services]);

  const activeModelOfficeName = names.offices[modelOffice] ?? '';
  const effectiveScope = useMemo(() => (
    scope.kind === 'office'
      ? scope
      : selectedOfficeId
        ? { ok: true, kind: 'office', officeId: selectedOfficeId }
        : { ok: true, kind: 'campus', officeId: null }
  ), [scope, selectedOfficeId]);

  const kpis = useMemo(
    () => dashboardKpis({ overview, lateRisk: models.lateRisk }),
    [overview, models.lateRisk],
  );
  const trendPulse = useMemo(() => dashboardTrendPulse(overview), [overview]);
  const lateRiskView = useMemo(
    () => dashboardLateRisk({
      lateRisk: models.lateRisk,
      officeName: activeModelOfficeName,
    }),
    [models.lateRisk, activeModelOfficeName],
  );
  const insightItems = useMemo(
    () => dashboardKeyInsights({
      overview,
      forecast: models.forecast,
      lateRisk: models.lateRisk,
      names,
      modelOffice,
    }),
    [overview, models.forecast, models.lateRisk, names, modelOffice],
  );
  const heatmapView = useMemo(
    () => dashboardComplianceHeatmap({ overview, scope: effectiveScope, offices, names }),
    [overview, effectiveScope, offices, names],
  );
  const tabCounts = useMemo(
    () => dashboardAuditCounts({ overview, scope: effectiveScope }),
    [overview, effectiveScope],
  );
  // S8: ratings of the same dates, for flag 5 (low rating) and the Client Satisfaction tab. A failed read just means no ratings are shown.
  const [ratingsResult, setRatingsResult] = useState({ items: [], key: null });
  const ratingFrom = overview?.from;
  const ratingTo = overview?.to;
  const ratingKey = JSON.stringify([selectedOfficeId || null, ratingFrom || null, ratingTo || null]);
  const ratings = ratingsResult.items;
  const ratingsLoading = Boolean(ratingFrom && ratingTo) && ratingsResult.key !== ratingKey;
  useEffect(() => {
    if (!ratingFrom || !ratingTo) return undefined;
    let cancelled = false;
    getRatingSummary({ officeId: selectedOfficeId || undefined, from: ratingFrom, to: ratingTo })
      .then((data) => !cancelled && setRatingsResult({ key: ratingKey, items: data?.items ?? [] }))
      .catch(() => !cancelled && setRatingsResult({ key: ratingKey, items: [] }));
    return () => { cancelled = true; };
  }, [ratingFrom, ratingTo, selectedOfficeId, ratingKey]);
  const showSatisfaction = hasSatisfaction(ratings);
  const dashboardTabs = useMemo(
    () => withSatisfactionTab(buildDashboardTabs({ ...tabCounts, isCampusRole }), showSatisfaction, lowRatingRows(ratings, effectiveScope).length, ratedServiceCount(ratings, effectiveScope)),
    [tabCounts, isCampusRole, showSatisfaction, ratings, effectiveScope],
  );

  const navigateAnchor = useCallback((anchorId) => {
    const targetTab = ANCHOR_TO_TAB[anchorId];
    if (!targetTab) return;
    setActiveTab(targetTab);
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        document.getElementById(anchorId)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      });
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const id = window.location.hash.replace(/^#/, '');
      if (id) navigateAnchor(id);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [navigateAnchor]);

  if (!scope.ok) {
    return (
      <StatusBanner
        variant="warning"
        message="Your account has no office assigned, so there are no analytics to show. Ask a Super Admin to assign your office."
      />
    );
  }
  if (status === 'loading' && !overview) return <Loading />;
  if (status === 'error' && !overview) return <StatusBanner variant="error" message={error} />;

  const forecastScopeNote = activeModelOfficeName;
  // Half-year has concrete Manila bounds immediately, before the first analytics answer returns. Other selections
  // use the answer's resolved range; a term has its own source-of-truth range from SMS.
  const periodInfo = periodSummary(period, { terms: termState.terms, presets: PERIODS });
  const periodRangeText = termText
    ? periodInfo.range
    : (periodRange.from && periodRange.to ? formatDateRange(periodRange.from, periodRange.to) : formatDateRange(overview?.from, overview?.to));

  return (
    <div
      className="space-y-4"
      data-testid="dashboard-analytics"
      onClick={(e) => {
        const anchor = e.target?.closest?.('a[href^="#"]');
        const id = anchor?.getAttribute('href')?.slice(1);
        if (id && ANCHOR_TO_TAB[id]) navigateAnchor(id);
      }}
    >
      <DashboardHeader
        scope={effectiveScope}
        scopeLabel={effectiveScope.kind === 'office' ? (names.offices[effectiveScope.officeId] || 'your office only') : 'the whole campus'}
        lastUpdated={lastUpdated}
        refreshing={refreshing}
        actions={(
          <DashboardExportMenu
            role={user.role}
            overview={overview}
            requestKey={requestKey}
            names={names}
            scopeLabel={effectiveScope.kind === 'office' ? (names.offices[effectiveScope.officeId] || '') : 'Whole campus'}
            visualHref={visualReportHref({ period, officeId: isCampusRole ? selectedOfficeId : '', serviceId: activeServiceId })}
          />
        )}
      />

      <DashboardFilterPanel
        data-testid="dashboard-filter-area"
        rangeTestId="dashboard-period-range"
        summary={{ ...periodInfo, range: periodRangeText }}
      >
        {isCampusRole ? (
          <div className={FIELD}>
            <label htmlFor="dashboard-office" className="label">Office scope</label>
            <SearchableSelect
              id="dashboard-office"
              options={[{ value: '', label: 'Whole campus' }, ...offices.map((o) => ({ value: o.office_id, label: o.office_name }))]}
              value={selectedOfficeId}
              onChange={setSelectedOfficeId}
              placeholder="Whole campus"
              clearable={false}
              data-testid="dashboard-office"
            />
          </div>
        ) : null}
        <div className={PERIOD_FIELD}>
          <label htmlFor="dashboard-period" className="label">Period</label>
          <PeriodSelect id="dashboard-period" value={period} onChange={setPeriod} presets={PERIODS} terms={termState.terms} summary={periodInfo} data-testid="dashboard-period" />
        </div>
        <div className={FIELD}>
          <label htmlFor="dashboard-service" className="label">Service</label>
          <SearchableSelect
            id="dashboard-service"
            options={dashboardServiceOptions}
            value={activeServiceId}
            onChange={setSelectedServiceId}
            placeholder="All services"
            noMatchText="No service matches what you typed."
            clearable={false}
            data-testid="dashboard-service"
          />
        </div>
      </DashboardFilterPanel>

      {refreshError ? (
        <StatusBanner
          variant="error"
          message={`The latest refresh failed, so these figures are from ${lastUpdated ? updatedLabel(lastUpdated).replace(/^Updated /, '') : 'earlier'}. ${refreshError}`}
        />
      ) : null}

      <ComplianceKpiGrid kpis={kpis} />

      <Tabs
        variant="analytics"
        label="Dashboard analytics sections"
        idPrefix="dashboard"
        tabs={dashboardTabs}
        value={activeTab}
        onChange={setActiveTab}
        supportingText={activeTab === 'charter' ? 'Select a service for details' : null}
      />

      <div {...tabPanelProps('dashboard', 'overview')} hidden={activeTab !== 'overview'} className="space-y-4 focus:outline-none">
        <div className={TWO_COLUMNS} data-testid="charts-row">
          <ComplianceTrendChart pulse={trendPulse} />
          <div className="flex flex-col gap-4" data-testid="monitoring-stack">
            <LateRiskPanel lateRisk={lateRiskView} loading={models.loading} actionHref="/late-risk" />
            <KeyInsightsPanel insights={insightItems} />
          </div>
        </div>

        <RequestForecastSection
          user={user}
          controlledOfficeId={modelOffice}
          externalRun={models.forecast}
          preloadedOffices={offices}
          preloadedServices={services}
          scopeLabel={forecastScopeNote}
          embedded
          onRunChange={(nextRun, runOfficeId) => {
            const effective = runOfficeId ?? nextRun?.officeId;
            if (nextRun && (!effective || modelOfficeRef.current === effective)) {
              setModels((prev) => ({
                ...prev,
                forecast: { state: 'ok', value: nextRun, message: '' },
              }));
            }
          }}
        />
      </div>

      <div {...tabPanelProps('dashboard', 'heatmap')} hidden={activeTab !== 'heatmap'} className="space-y-4 focus:outline-none">
        <ComplianceHeatmap heatmap={heatmapView} scope={effectiveScope} />
      </div>

      <div {...tabPanelProps('dashboard', 'charter')} hidden={activeTab !== 'charter'} className="space-y-4 focus:outline-none">
        <ServicePerformancePanel overview={overview} names={names} />
        <ServiceCharterPanel
          key={`${period}:${selectedOfficeId}`}
          overview={overview}
          period={period}
          periodRange={periodRange}
          offices={offices}
          services={services}
          servicesLoaded={catalogueLoaded}
          names={names}
          scope={effectiveScope}
          loading={status === 'loading' && !overview}
          error={status === 'error' && !overview ? error : null}
          showUnusual={false}
        />
      </div>

      <div {...tabPanelProps('dashboard', 'unusual')} hidden={activeTab !== 'unusual'} className="space-y-4 focus:outline-none">
        <UnusualCasesPanel
          overview={overview}
          names={names}
          scope={effectiveScope}
          loading={status === 'loading' && !overview}
          error={status === 'error' && !overview ? error : null}
        />
        <CaseFlagsPanel overview={overview} ratings={ratings} ratingsLoading={ratingsLoading} names={names} scope={effectiveScope} />
      </div>

      {showSatisfaction ? (
        <div {...tabPanelProps('dashboard', 'satisfaction')} hidden={activeTab !== 'satisfaction'} className="space-y-4 focus:outline-none">
          <ClientSatisfactionPanel ratings={ratings} loading={ratingsLoading} names={names} scope={effectiveScope} />
        </div>
      ) : null}

      <AboutAnalyticsPanel
        completedRows={overview?.about?.completed_rows}
        lateCases={overview?.about?.late_cases}
      />
    </div>
  );
}
