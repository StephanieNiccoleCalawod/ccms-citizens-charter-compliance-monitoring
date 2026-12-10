'use client';

import CalculationInfo from '../analytics/CalculationInfo.js';
import { useMemo, useRef, useState } from 'react';
import { getInsightsCell } from '../../lib/api/insights.js';
import {
  MIN_CELL_COMPLETED,
  SERVICE_RISK_LEGEND,
  SERVICE_RISK_STYLES,
  buildServiceLateRateModel,
  filterNoActivityServices,
} from '../../lib/ui/insights.js';
import { notify } from '../../lib/ui/notify.js';
import SearchInput from '../forms/SearchInput.js';
import EmptyState from '../ui/EmptyState.js';
import ServiceCellDetail from './ServiceCellDetail.js';

/**
 * Late Rate by Office & Service (CCCMS Dashboard office monitoring grid):
 * 3-column office cards with status badges (N flagged / Low volume / On track),
 * full-width semantic service bars, All Active / Flagged High Late Rate / Too Few to Judge filters with counts,
 * weekly cell drilldown, and a searchable collapsible section for services with no transactions this period.
 */
export default function ServiceLateRateMatrix({
  overview,
  period = 'monthly',
  periodRange = {},
  offices = [],
  services = [],
  servicesLoaded = true,
  names = {},
  scope = { kind: 'campus', officeId: null },
}) {
  const [filter, setFilter] = useState('all');
  const [inactiveOpen, setInactiveOpen] = useState(false);
  const [lowVolumeOpen, setLowVolumeOpen] = useState(false);
  const [expandedOffices, setExpandedOffices] = useState(() => new Set());
  const [inactiveQuery, setInactiveQuery] = useState('');
  const [selectedCell, setSelectedCell] = useState(null);
  const [cellData, setCellData] = useState(null);
  const reqSeqRef = useRef(0);

  function toggleExpanded(officeId) {
    setExpandedOffices((prev) => {
      const next = new Set(prev);
      if (next.has(officeId)) next.delete(officeId); else next.add(officeId);
      return next;
    });
  }

  const minCompleted = Math.max(MIN_CELL_COMPLETED, Number(overview?.min_cell_completed) || 0);

  const model = useMemo(
    () => buildServiceLateRateModel({
      heatmap: overview?.heatmap ?? [],
      offices,
      services,
      names,
      scope,
      filter,
      minCompleted,
    }),
    [overview?.heatmap, offices, services, names, scope, filter, minCompleted],
  );

  const filteredNoActivity = useMemo(
    () => filterNoActivityServices(model.noActivityServices, inactiveQuery),
    [model.noActivityServices, inactiveQuery],
  );

  const inactiveOfficeSummary = useMemo(() => {
    const distinct = [...new Set(model.noActivityServices.map((s) => s.office_name).filter(Boolean))];
    if (distinct.length === 0) return '';
    if (distinct.length <= 3) return distinct.join(', ');
    return `${distinct.slice(0, 3).join(', ')} & ${distinct.length - 3} more`;
  }, [model.noActivityServices]);

  // The default "All Active" view mixes a handful of offices that actually need a look with dozens that don't
  // (every one of their services is still too few completed transactions to judge). Those stay in the grid as
  // full cards; the rest move to a compact, collapsed-by-default list below so the signal isn't buried in noise.
  // An explicit filter (Flagged / Too Few) already narrows the view on its own, so it keeps the plain, single grid.
  const showTiered = filter === 'all';
  const attentionRows = showTiered ? model.officeRows.filter((row) => !row.low_volume) : model.officeRows;
  const lowVolumeRows = showTiered ? model.officeRows.filter((row) => row.low_volume) : [];

  const filterButtons = [
    { value: 'all', label: `All Active (${model.counts.all})` },
    { value: 'flagged', label: `Flagged Services (${model.counts.flagged})`, flagged: true },
    { value: 'too_few', label: `Too Few to Judge (${model.counts.tooFew})` },
  ];

  async function openCell(card) {
    const seq = ++reqSeqRef.current;
    setSelectedCell(card);
    setCellData(null);
    try {
      const detail = await getInsightsCell({ officeId: card.office_id, serviceId: card.service_id, period, ...periodRange });
      if (seq === reqSeqRef.current) setCellData(detail);
    } catch (failure) {
      if (seq === reqSeqRef.current) {
        setCellData(null);
        notify.toast.error(failure?.message || 'Detail could not be loaded.');
      }
    }
  }

  const emptyMessage = filter === 'flagged'
    ? 'No flagged services in this period.'
    : filter === 'too_few'
      ? 'No services with insufficient completed transactions in this period.'
      : 'No completed transactions in this period.';

  return (
    <section
      aria-labelledby="service-heatmap-title"
      id="service-heatmap"
      className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-sm"
      data-testid="insights-heatmap"
    >
      <div className="p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 id="service-heatmap-title" className="title-card text-[#202938]">
                Late Rate by Office &amp; Service
              </h3>
              <CalculationInfo calculation={overview?.calculations?.service_late_rates ?? null} subject="the late rate by office and service" testId="service-heatmap-calc" />
            </div>
            <p className="mt-1 font-sans text-sm text-[#55637A]">
              Services with fewer than {minCompleted} completed transactions are marked as{' '}
              <span className="font-semibold text-[#202938]">Too few to judge</span>. Select a service to see its weekly breakdown and late transactions.
            </p>
          </div>

          <div
            role="group"
            aria-label="Filter services by late rate status"
            className="flex max-w-full shrink-0 flex-wrap items-center gap-2 overflow-x-auto"
            data-testid="heatmap-status-filter"
          >
            {filterButtons.map((opt) => {
              const selected = filter === opt.value;
              const unselectedStyle = opt.flagged && model.counts.flagged > 0
                ? 'border-pup-maroon-subtle bg-pup-maroon-light text-pup-maroon hover:border-pup-maroon hover:bg-pup-maroon-light'
                : 'border-[#E2E8F0] bg-[#F4F5F8] text-[#55637A] hover:border-slate-300 hover:bg-white hover:text-[#202938]';
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setFilter(opt.value)}
                  data-testid={`heatmap-filter-${opt.value}`}
                  className={`cursor-pointer whitespace-nowrap rounded-lg border px-3 py-1.5 font-sans text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon focus-visible:ring-offset-1 ${selected
                      ? 'border-pup-maroon bg-pup-maroon text-white shadow-xs'
                      : unselectedStyle
                    }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-4 space-y-1.5">
          <ul className="flex flex-wrap items-center gap-x-5 gap-y-2" aria-label="Risk legend" data-testid="service-risk-legend">
            {SERVICE_RISK_LEGEND.map((item) => (
              <li key={item.key} className="inline-flex items-center gap-2 font-sans text-xs text-[#55637A]">
                <span aria-hidden="true" className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-xs border text-xs font-bold ${item.swatch}`}>
                  {item.mark}
                </span>
                <span>{item.label}</span>
              </li>
            ))}
          </ul>
          <p className="font-sans text-xs text-[#55637A]">
            Targets follow the ARTA Citizen&apos;s Charter: over 95% on time meets the target; more than 20% late is over the limit. Cells under {minCompleted} completed transactions are not judged.
          </p>
        </div>

        {model.officeRows.length === 0 ? (
          <EmptyState
            role="status"
            surface="subtle"
            size="compact"
            variant={filter === 'flagged' ? 'success' : filter === 'too_few' ? 'search' : 'neutral'}
            icon={filter === 'flagged' ? 'check' : filter === 'too_few' ? 'search' : 'chart'}
            title={
              filter === 'flagged'
                ? 'No Flagged Services Found'
                : filter === 'too_few'
                  ? 'No Matching Services Found'
                  : 'No Records for This Period'
            }
            actionLabel={filter ? 'Show All Services' : undefined}
            onAction={filter ? () => setFilter('') : undefined}
            className="mt-5"
            data-testid="service-matrix-empty"
          >
            {emptyMessage}
          </EmptyState>
        ) : (
          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="service-office-rows">
            {attentionRows.map((row) => {
              const hasFlagged = row.flagged_count > 0;
              const collapseTooFew = showTiered;
              const priorityCards = collapseTooFew ? row.cards.filter((c) => c.risk !== 'too_few') : row.cards;
              const tooFewCards = collapseTooFew ? row.cards.filter((c) => c.risk === 'too_few') : [];
              const expanded = expandedOffices.has(row.office_id);
              const visibleCards = expanded ? row.cards : priorityCards;
              return (
                <div
                  key={row.office_id}
                  data-testid="service-office-row"
                  data-flagged={hasFlagged ? 'true' : 'false'}
                  className={`flex flex-col rounded-xl border p-4 transition-colors ${hasFlagged ? 'border-pup-maroon-subtle bg-[#FFFDFD]' : 'border-[#E2E8F0] bg-white'
                    }`}
                >
                  <div className="flex items-start justify-between gap-2 pb-3">
                    <p className="min-w-0 font-sans text-sm font-bold leading-snug text-[#202938]">{row.office_name}</p>
                    {hasFlagged ? (
                      <span
                        data-testid="office-status-badge"
                        className="inline-flex shrink-0 items-center rounded-md border border-pup-maroon-subtle bg-pup-maroon-light px-2 py-0.5 font-sans text-xs font-semibold text-pup-maroon"
                      >
                        {row.flagged_count} flagged
                      </span>
                    ) : row.low_volume ? (
                      <span
                        data-testid="office-status-badge"
                        className="inline-flex shrink-0 items-center rounded-md border border-[#E2E8F0] bg-[#F4F5F8] px-2 py-0.5 font-sans text-xs font-semibold text-[#55637A]"
                      >
                        Low volume
                      </span>
                    ) : (
                      <span
                        data-testid="office-status-badge"
                        className="inline-flex shrink-0 items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-sans text-xs font-semibold text-emerald-700"
                      >
                        On track
                      </span>
                    )}
                  </div>

                  <div className="max-h-72 space-y-1.5 overflow-y-auto pr-0.5">
                    {visibleCards.map((card) => {
                      const style = SERVICE_RISK_STYLES[card.risk] ?? SERVICE_RISK_STYLES.too_few;
                      const isSelected = selectedCell?.office_id === card.office_id && selectedCell?.service_id === card.service_id;
                      return (
                        <button
                          key={`${card.office_id}-${card.service_id}`}
                          type="button"
                          onClick={() => openCell(card)}
                          data-testid="heat-cell"
                          data-risk={card.risk}
                          title={`${card.service_name} (${card.completed} completed, ${card.late} late)`}
                          aria-label={`${card.service_name}: ${card.label}, ${card.completed} completed`}
                          className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon focus-visible:ring-offset-1 ${style.card} ${isSelected ? 'border-pup-maroon ring-2 ring-gold ring-offset-1' : ''
                            }`}
                        >
                          <span className={`min-w-0 font-sans text-xs font-medium leading-snug ${style.codeText}`}>
                            {card.service_name || 'Service'}
                          </span>
                          <span className={`shrink-0 font-sans text-xs font-semibold tabular-nums ${style.valueText}`}>
                            {card.label}
                          </span>
                        </button>
                      );
                    })}
                    {!expanded && tooFewCards.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => toggleExpanded(row.office_id)}
                        data-testid="office-row-show-too-few"
                        className="w-full cursor-pointer rounded-lg px-3 py-1.5 text-center font-sans text-xs font-semibold text-[#55637A] transition-colors hover:bg-[#F4F5F8] hover:text-[#202938]"
                      >
                        +{tooFewCards.length} too few to judge
                      </button>
                    ) : null}
                    {expanded && collapseTooFew ? (
                      <button
                        type="button"
                        onClick={() => toggleExpanded(row.office_id)}
                        className="w-full cursor-pointer rounded-lg px-3 py-1.5 text-center font-sans text-xs font-semibold text-[#55637A] transition-colors hover:bg-[#F4F5F8] hover:text-[#202938]"
                      >
                        Show fewer
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {lowVolumeRows.length > 0 ? (
          <div className="mt-4 overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]" data-testid="low-volume-offices">
            <button
              type="button"
              onClick={() => setLowVolumeOpen((prev) => !prev)}
              aria-expanded={lowVolumeOpen}
              data-testid="low-volume-toggle"
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[#F1F5F9] focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
            >
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="inline-flex items-center justify-center rounded-md bg-[#E2E8F0]/80 px-2 py-0.5 font-sans text-xs font-bold tabular-nums text-[#202938]">
                  {lowVolumeRows.length}
                </span>
                <span className="font-sans text-xs font-bold text-[#202938]">
                  Low-volume offices &mdash; every service still has too few completed transactions to judge
                </span>
              </span>
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
                className={`h-4 w-4 shrink-0 text-[#55637A] transition-transform ${lowVolumeOpen ? 'rotate-180' : ''}`}>
                <path d="m5 8 5 5 5-5" />
              </svg>
            </button>
            {lowVolumeOpen ? (
              <ul className="grid gap-2 border-t border-[#E2E8F0] px-4 py-3.5 sm:grid-cols-2 xl:grid-cols-3">
                {lowVolumeRows.map((row) => (
                  <li key={row.office_id} data-testid="low-volume-office-row" className="flex items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 font-sans text-xs text-[#202938]">
                    <span className="truncate font-medium">{row.office_name}</span>
                    <span className="shrink-0 text-[#55637A]">{row.cards.length} service{row.cards.length === 1 ? '' : 's'}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        <ServiceCellDetail cell={selectedCell} cellData={cellData} onClose={() => setSelectedCell(null)} />

        <div className="mt-5 overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]" data-testid="no-services-period">
          <button
            type="button"
            onClick={() => setInactiveOpen((prev) => !prev)}
            aria-expanded={inactiveOpen}
            data-testid="no-services-toggle"
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[#F1F5F9] focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span
                data-testid="no-services-count"
                className="inline-flex items-center justify-center rounded-md bg-[#E2E8F0]/80 px-2 py-0.5 font-sans text-xs font-bold tabular-nums text-[#202938]"
              >
                {model.noActivityServices.length}
              </span>
              <span className="font-sans text-xs font-bold text-[#202938]">
                Services with no transactions this period
              </span>
              {inactiveOfficeSummary ? (
                <span className="truncate font-sans text-xs text-[#55637A]">
                  &mdash; {inactiveOfficeSummary}
                </span>
              ) : null}
            </div>
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`h-4 w-4 shrink-0 text-[#55637A] transition-transform ${inactiveOpen ? 'rotate-180' : ''}`}
            >
              <path d="m5 8 5 5 5-5" />
            </svg>
          </button>

          {inactiveOpen ? (
            <div className="border-t border-[#E2E8F0] px-4 py-3.5">
              {!servicesLoaded ? (
                <p className="font-sans text-xs text-[#55637A]">Loading service catalogue…</p>
              ) : model.noActivityServices.length === 0 ? (
                <p className="font-sans text-xs text-[#55637A]" data-testid="no-activity-empty">
                  All active services had completed transactions in this period.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="w-full sm:w-80">
                    <SearchInput
                      value={inactiveQuery}
                      onChange={(e) => setInactiveQuery(e.target.value)}
                      customPlaceholder={`Filter ${model.noActivityServices.length} services with no transactions this period...`}
                      aria-label="Filter services with no transactions this period"
                      data-testid="no-activity-search"
                    />
                  </div>
                  {filteredNoActivity.length === 0 ? (
                    <p className="font-sans text-xs text-[#55637A]" data-testid="no-activity-filter-empty">
                      No services with zero transactions match &ldquo;{inactiveQuery}&rdquo;.
                    </p>
                  ) : (
                    <ul className="grid max-h-60 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                      {filteredNoActivity.map((s) => (
                        <li
                          key={`${s.office_id}-${s.service_id}`}
                          data-testid="no-activity-chip"
                          title={s.office_name ? `${s.service_name} — ${s.office_name}` : s.service_name}
                          className="flex items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 font-sans text-xs text-[#202938]"
                        >
                          <span className="truncate font-medium">{s.service_name}</span>
                          <span className="shrink-0 font-sans text-xs tabular-nums text-[#55637A]">0 transactions</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
