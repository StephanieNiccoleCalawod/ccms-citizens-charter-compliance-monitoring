'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ROLES } from 'ccms-shared/roles';
import ErrorBanner from '../feedback/ErrorBanner.js';
import StatusBanner from '../feedback/StatusBanner.js';
import Modal from '../modals/Modal.js';
import SearchInput from '../forms/SearchInput.js';
import FilterBar from '../forms/FilterBar.js';
import Button from '../ui/Button.js';
import DataTable from '../ui/DataTable.js';
import EmptyState from '../ui/EmptyState.js';
import IconButton from '../ui/IconButton.js';
import StatusBadge from '../ui/StatusBadge.js';
import { OFFICES_API } from '../../lib/api/catalogue.js';
import { apiFetch } from '../../lib/auth/session.js';
import { formatDateTime } from '../../lib/ui/date-format.js';
import {
  buildLateRiskMilestones,
  deriveLateRiskItemMetrics,
  minutesText,
} from '../../lib/ui/insights.js';
import { mainReasonText } from '../../lib/ui/late-risk-reason.js';
import { combineCampusRisk } from '../../lib/ui/campus-risk.js';
import { useSingleSubmit } from '../../lib/ui/useSingleSubmit.js';
import RiskLevelDropdown from './RiskLevelDropdown.js';

const API = '/api/operations/analytics/late-risk';
const percent = (value) => `${Math.round(Number(value) * 100)}%`;
const LEVEL_LABEL = { HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' };
const LEVEL_RANK = { HIGH: 3, MEDIUM: 2, LOW: 1 };

/** The "Scoring model" status badge (Unavailable / Trained / Rule-based) for a model, however it is shown -
 * the right-side panel this used to live in and the ScoringModelInfo popover that replaced it both call this. */
export function modelBadgeFor(model) {
  if (!model) return { label: 'Unavailable', variant: 'neutral' };
  return model.method === 'trained'
    ? { label: 'Estimate · Past cases', variant: 'success' }
    : { label: 'Estimate · Charter rules', variant: 'neutral' };
}

export function LateRiskModelSummary({ model }) {
  if (!model) {
    return (
      <p className="text-sm text-[#55637A]" data-testid="late-risk-model-summary">
        The estimate details appear once the list has loaded.
      </p>
    );
  }

  const medPct = model.thresholds ? Math.round(Number(model.thresholds.medium) * 100) : null;
  const highPct = model.thresholds ? Math.round(Number(model.thresholds.high) * 100) : null;

  return (
    <div className="space-y-4 text-xs text-[#202938]" data-testid="late-risk-model-summary">
      {model.thresholds ? (
        <div className="space-y-2.5">
          <span className="block font-sans text-xs font-semibold text-[#334155]">
            Chance of being late
          </span>
          <div className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-[#E2E8F0]">
            <div className="h-full flex-1 bg-emerald-500" />
            <div className="h-full flex-1 bg-amber-400" />
            <div className="h-full flex-1 bg-red-600" />
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg border border-emerald-300 bg-emerald-50/70 px-2 py-2">
              <span className="block font-sans text-xs font-bold text-emerald-800">✓ Low</span>
              <span className="mt-0.5 block font-sans text-[11px] tabular-nums text-emerald-800">&lt; {medPct}%</span>
            </div>
            <div className="rounded-lg border border-[#E5B53A] bg-[#FFFBEB] px-2 py-2">
              <span className="block font-sans text-xs font-bold text-[#92400E]">! Medium</span>
              <span className="mt-0.5 block font-sans text-[11px] tabular-nums text-[#92400E]">
                {medPct}%&ndash;{Math.max(medPct, highPct - 1)}%
              </span>
              <span className="sr-only">Medium from {percent(model.thresholds.medium)}</span>
            </div>
            <div className="rounded-lg border border-red-300 bg-red-50 px-2 py-2">
              <span className="block font-sans text-xs font-bold text-red-800">▲ High</span>
              <span className="mt-0.5 block font-sans text-[11px] tabular-nums text-red-800">&ge; {highPct}%</span>
              <span className="sr-only">High from {percent(model.thresholds.high)}</span>
            </div>
          </div>
        </div>
      ) : null}

      <details className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
        <summary className="cursor-pointer font-sans text-xs font-semibold text-[#334155] select-none">
          Details for administrators
        </summary>
        <div className="mt-2.5 space-y-2 border-t border-[#E2E8F0] pt-2.5">
          {model.trained_at ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-sans text-[#55637A]">Last updated</span>
              <span className="font-sans font-semibold tabular-nums text-[#202938]">
                <span className="sr-only">Training time </span>
                <time dateTime={model.trained_at}>{formatDateTime(model.trained_at)}</time>
              </span>
            </div>
          ) : null}
          {model.rows ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-sans text-[#55637A]">Past cases reviewed</span>
              <span className="font-sans font-semibold tabular-nums text-[#202938]">
                {model.rows.toLocaleString('en-PH')} records<span className="sr-only"> used</span> &middot; {model.late_cases.toLocaleString('en-PH')} finished late<span className="sr-only"> in training</span>
              </span>
            </div>
          ) : null}
          {!model.trained_at && !model.rows ? (
            <p className="font-sans text-[#55637A]">
              Using Citizen&rsquo;s Charter time-limit rules until enough past records accumulate.
            </p>
          ) : null}
          {model.status === 'INSUFFICIENT_DATA' ? <p className="text-[#55637A]">Training needs at least 60 late cases in its training set.</p> : null}
          {model.status === 'FAILED' ? <p className="text-red-700">The last model update attempt failed.</p> : null}
          {model.status === 'STALE' ? <p className="text-[#92400E]">The last successful model update is more than seven days old.</p> : null}
        </div>
      </details>
    </div>
  );
}

// Sorting is local: the service sends every open transaction of the office at once, highest risk first.
function sortRows(items, sort) {
  if (!sort) return items;
  const sign = sort.direction === 'asc' ? 1 : -1;
  const value = sort.key === 'risk'
    ? (row) => (LEVEL_RANK[row.level] ?? 0) * 10 + (row.probability ?? 0)
    : sort.key === 'consumed'
      ? (row) => deriveLateRiskItemMetrics(row).share ?? -1
      : sort.key === 'tracking_no'
        ? (row) => String(row.tracking_no ?? '')
        : (row) => Number(row.working_minutes_left) || 0;

  return [...items].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (typeof va === 'string' || typeof vb === 'string') {
      return sign * String(va).localeCompare(String(vb));
    }
    return sign * (va - vb);
  });
}

function RiskScorePill({ row, showProbability }) {
  const lvl = String(row?.level ?? '').toUpperCase();
  const prob = showProbability && row?.probability != null ? ` ${percent(row.probability)}` : '';

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <StatusBadge variant={lvl.toLowerCase()} className="tabular-nums">
        {LEVEL_LABEL[lvl] ?? lvl}{prob}
      </StatusBadge>
      {row.rule_based ? <span className="text-[11px] text-[#55637A]">Based on Charter limit</span> : null}
    </span>
  );
}

/**
 * Centered modal dialog for Escalate (high-risk / overdue) and Inspect (within time limit / review) actions.
 * Uses the shared CCCMS <Modal> component to display Detail Header, Citizen's Charter Service card,
 * Time Limit Used card, Processing Milestones timeline, and the one real action: open the transaction record (no Escalate button: nothing stores an escalation).
 */
export function LateRiskDetailDrawer({
  item,
  mode = 'inspect',
  officeName = '',
  asOf = null,
  showProbability = false,
  isExecutive = false,
  onClose,
}) {
  const router = useRouter();

  if (!item) return null;

  const m = deriveLateRiskItemMetrics(item);
  const lvl = String(item.level ?? '').toUpperCase();
  const isOverdueOrHigh = m.isOverLimit || lvl === 'HIGH';
  const isEscalateMode = mode === 'escalate' || isOverdueOrHigh;
  const isOverdue = m.overdueMinutes != null || (m.share !== null && m.share > 1);
  const probText = showProbability && item.probability != null ? ` ${percent(item.probability)}` : '';

  const formattedStart = item.started_at ? formatDateTime(item.started_at) : '';
  const formattedAsOf = asOf ? formatDateTime(asOf) : '';
  const milestones = buildLateRiskMilestones(item, { formattedStart, formattedAsOf });

  const processorLabel = isExecutive
    ? 'Protected (Executive view)'
    : item.started_by_name
      ? (item.started_by_position ? `${item.started_by_name} (${item.started_by_position})` : item.started_by_name)
      : 'Assigned Office Staff';

  const submittedLabel = formattedStart || formattedAsOf || 'Recorded in queue';
  const minsLeft = item.working_minutes_left != null && Number.isFinite(Number(item.working_minutes_left))
    ? Math.max(0, Number(item.working_minutes_left)) : null;
  const exactPercentage = m.share === null ? null : (m.share * 100).toLocaleString('en-PH', { maximumFractionDigits: 10 });

  return (
    <>
      <Modal
        open={Boolean(item)}
        title={item.tracking_no}
        onClose={onClose}
        widthClass="max-w-lg"
        hideHeader
        flushBody
      >
        <div
          data-testid="late-risk-detail-drawer"
          data-mode={isEscalateMode ? 'escalate' : 'inspect'}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          {/* 1. Detail Header */}
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#E2E8F0] px-5 py-4">
            <div className="min-w-0">
              <h2
                id="late-risk-drawer-title"
                data-testid="late-risk-drawer-tracking"
                className="break-words tabular-nums text-lg font-bold text-[#202938]"
              >
                {item.tracking_no}
              </h2>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {officeName ? (
                  <span className="font-sans text-xs font-medium text-[#64748B]">
                    {officeName}
                  </span>
                ) : null}
                <StatusBadge
                  variant={lvl.toLowerCase()}
                  data-testid="late-risk-drawer-badge"
                  className="tabular-nums"
                >
                  {LEVEL_LABEL[lvl] ?? lvl}{probText}
                </StatusBadge>
              </div>
            </div>

            <IconButton
              onClick={onClose}
              label="Close transaction details"
              className="shrink-0"
              data-testid="late-risk-drawer-close"
            >
              <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M5 5l10 10M15 5L5 15" />
              </svg>
            </IconButton>
          </div>

          {/* Scrollable Body */}
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
            {/* 2. Citizen's Charter Service Card */}
            <section
              aria-label="Citizen's Charter service"
              data-testid="late-risk-drawer-service"
              className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4"
            >
              <span className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                Citizen&rsquo;s Charter Service
              </span>
              <p className="mt-1 break-words font-sans text-sm font-bold leading-snug text-[#202938]">
                {item.service_name}
              </p>

              <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[#E2E8F0] pt-3 text-xs sm:grid-cols-2">
                <div>
                  <span className="block font-sans text-[11px] text-[#64748B]">Assigned Processor</span>
                  <span className="mt-0.5 block font-sans font-semibold text-[#202938]">{processorLabel}</span>
                </div>
                <div>
                  <span className="block font-sans text-[11px] text-[#64748B]">Submitted</span>
                  <span className="mt-0.5 block tabular-nums font-semibold text-[#202938]">{submittedLabel}</span>
                </div>
              </div>
            </section>

            {/* 3. Time Limit Used Card */}
            <section
              aria-label="Deadline summary"
              data-testid="late-risk-drawer-sla"
              className={`rounded-xl border p-4 ${isOverdue
                ? 'border-[#F3C5C5] bg-[#FDF2F2]/75'
                : 'border-[#E2E8F0] bg-white'
                }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-sans text-xs">
                <span data-testid="late-risk-deadline-status" className={`text-sm font-bold ${isOverdue ? 'text-rose-700' : 'text-[#202938]'}`}>
                  {isOverdue ? (m.overdueText || 'Overdue (working time unavailable)') : minsLeft === 0 ? 'Time limit reached' : minsLeft === null ? 'Deadline status unavailable' : 'Within time limit'}
                </span>
                <span
                  data-testid="late-risk-drawer-consumption"
                  className={`tabular-nums font-bold ${isOverdue
                    ? 'text-rose-700'
                    : lvl === 'MEDIUM'
                      ? 'text-[#92400E]'
                      : 'text-emerald-700'
                    }`}
                >
                  {m.share !== null ? `${m.barFillPct}% of limit used` : 'Time used unavailable'}
                </span>
              </div>

              <div
                role="progressbar"
                aria-valuenow={m.share === null ? undefined : m.barFillPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={m.share === null ? 'Time limit used: unavailable' : `Time limit used: ${m.consumptionLabel}`}
                className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]"
              >
                <div
                  style={{ width: `${m.share === null ? 0 : m.barFillPct}%` }}
                  className={`h-full rounded-full ${isOverdue
                    ? 'bg-rose-600'
                    : lvl === 'MEDIUM'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                    }`}
                />
              </div>
              {exactPercentage !== null && m.share > 1 ? (
                <p className="mt-2 text-xs text-[#64748B]" data-testid="late-risk-exact-consumption">Actual time used: {exactPercentage}% of the Charter limit</p>
              ) : null}

              <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="rounded-lg border border-[#E2E8F0] bg-white p-2.5">
                  <span className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                    Charter Limit
                  </span>
                  <span className="mt-1 block tabular-nums text-xs font-bold text-[#202938] sm:text-sm">
                    {m.limitText}
                  </span>
                  <span className="mt-0.5 block tabular-nums text-[10px] text-[#64748B]">
                    {m.limitMinutes ? `(${m.limitMinutes.toLocaleString('en-PH')} min)` : `(${m.limitSubtext})`}
                  </span>
                </div>

                <div className="rounded-lg border border-[#E2E8F0] bg-white p-2.5">
                  <span className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                    Working time elapsed
                  </span>
                  <span className="mt-1 block tabular-nums text-xs font-bold text-[#202938] sm:text-sm">
                    {m.elapsedText}
                  </span>
                  <span className="mt-0.5 block tabular-nums text-[10px] text-[#64748B]">
                    {m.elapsedMinutes != null ? `(${m.elapsedMinutes.toLocaleString('en-PH')} min)` : m.elapsedSubtext}
                  </span>
                </div>

                <div className="rounded-lg border border-[#E2E8F0] bg-white p-2.5">
                  <span className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
                    Working time left
                  </span>
                  <span
                    className={`mt-1 block font-sans text-xs font-bold tabular-nums sm:text-sm ${isOverdue ? 'text-red-700' : 'text-emerald-700'
                      }`}
                  >
                    {minsLeft === null ? '—' : minutesText(minsLeft)}
                  </span>
                  <span className="mt-0.5 block font-sans text-[10px] text-[#55637A]">
                    {isOverdue ? 'Past time limit' : minsLeft === 0 ? 'Time limit reached' : minsLeft === null ? 'Not available' : 'Within time limit'}
                  </span>
                </div>
              </div>
            </section>

            {/* 4. Processing Milestones */}
            <section aria-label="Processing milestones" data-testid="late-risk-drawer-milestones">
              <h3 className="font-sans text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                Processing Milestones
              </h3>

              <ol className="mt-3 space-y-3">
                {milestones.map((step, idx) => {
                  const isLast = idx === milestones.length - 1;
                  const dotClass = step.state === 'completed'
                    ? 'bg-emerald-500 ring-4 ring-emerald-50'
                    : step.state === 'stalled'
                      ? 'bg-rose-600 ring-4 ring-rose-50'
                      : step.state === 'on_track'
                        ? 'bg-emerald-500 ring-4 ring-emerald-50'
                        : 'bg-slate-300 ring-4 ring-slate-100';

                  const titleClass = step.state === 'stalled'
                    ? 'text-rose-700'
                    : 'text-[#202938]';

                  const subClass = step.state === 'stalled'
                    ? 'font-semibold text-rose-600'
                    : 'text-[#64748B]';
                  const stateLabel = step.state === 'completed' ? 'Completed'
                    : step.state === 'pending' ? 'Pending' : 'Current';

                  return (
                    <li key={step.id || idx} className="relative flex items-start gap-3">
                      {!isLast ? (
                        <span
                          aria-hidden="true"
                          className="absolute left-[7px] top-5 h-full w-px bg-[#E2E8F0]"
                        />
                      ) : null}
                      <span
                        aria-hidden="true"
                        className={`relative z-10 mt-1 h-3.5 w-3.5 shrink-0 rounded-full ${dotClass}`}
                      />
                      <div className="min-w-0 pb-1">
                        <p className={`font-sans text-xs font-bold leading-snug ${titleClass}`}>
                          {step.title}
                        </p>
                        <p className="mt-0.5 text-[11px] font-semibold text-[#55637A]">{stateLabel}</p>
                        <p className={`mt-0.5 tabular-nums text-[11px] ${subClass}`}>
                          {step.subtitle}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          </div>

          {/* 5. Modal Footer Actions */}
          {item.can_open ? (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
              <Button
                variant="primary"
                size="sm"
                data-testid="late-risk-drawer-open-record"
                onClick={() => router.push(`/transactions/${encodeURIComponent(item.transaction_id)}`)}
              >
                Open Transaction Record
              </Button>
            </div>
          ) : null}
        </div>
      </Modal>
    </>
  );
}

export function LateRiskTable({
  data,
  loading,
  showProbability,
  itemsOverride,
  onSelectAction,
  totalCount = null,
  filtered = false,
  onClearFilters = null,
}) {
  const [sort, setSort] = useState({ key: 'risk', direction: 'desc' });
  const rows = useMemo(() => sortRows(itemsOverride ?? data?.items ?? [], sort), [itemsOverride, data, sort]);
  const changeSort = (key) => setSort((current) => (current?.key === key ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' } : { key, direction: key === 'minutes' ? 'asc' : 'desc' }));
  const emptyFiltered = filtered && (totalCount === null || totalCount > 0);

  const columns = [
    {
      key: 'tracking_no',
      header: 'Tracking # & Service',
      width: '30%',
      sortable: true,
      render: (row) => (
        <div className="min-w-0 space-y-0.5 whitespace-normal">
          {row.can_open ? (
            <Link href={`/transactions/${encodeURIComponent(row.transaction_id)}`} className="row-action px-0 tabular-nums">
              {row.tracking_no}
            </Link>
          ) : (
            <span className="block td-id">{row.tracking_no}</span>
          )}
          <p className="td-secondary">{row.service_name}</p>
          {row.office_name ? <p className="td-secondary">{row.office_name}</p> : null}
          <p className="td-secondary" data-testid="late-risk-main-reason">{mainReasonText(row.main_reason_code)}</p>
        </div>
      ),
    },
    {
      key: 'risk',
      header: 'Chance of being late',
      width: '15%',
      sortable: true,
      render: (row) => <RiskScorePill row={row} showProbability={showProbability} />,
    },
    {
      key: 'consumed',
      header: 'Share of Charter time used',
      width: '25%',
      sortable: true,
      render: (row) => {
        const m = deriveLateRiskItemMetrics(row);
        const barTone = m.isOverLimit || row.level === 'HIGH'
          ? 'bg-red-600'
          : row.level === 'MEDIUM'
            ? 'bg-amber-400'
            : 'bg-emerald-500';
        return (
          <div className="space-y-1.5 whitespace-normal">
            <div className="flex flex-wrap items-center justify-between gap-1.5 font-sans text-xs">
              <span className="td-num font-semibold">
                {m.overdueText ?? (m.pctUsed !== null ? `${Math.round(m.pctUsed).toLocaleString('en-PH')}% used` : row.reason)}
              </span>
              {m.isOverLimit ? (
                <StatusBadge variant="overdue">
                  Overdue
                </StatusBadge>
              ) : (
                <span className="font-sans text-[11px] text-[#55637A]">Within time limit</span>
              )}
            </div>
            <div
              role="progressbar"
              aria-valuenow={m.barFillPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Share of Charter time used: ${m.consumptionLabel}`}
              className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]"
            >
              <div className={`h-full rounded-full ${barTone}`} style={{ width: `${m.barFillPct}%` }} />
            </div>
          </div>
        );
      },
    },
    {
      key: 'minutes',
      header: 'Working time left',
      width: '14%',
      align: 'right',
      sortable: true,
      render: (row) => {
        const mins = Number(row.working_minutes_left ?? 0);
        const breached = mins <= 0;
        return (
          <div className="space-y-0.5 text-right">
            <span className={`block td-num font-semibold ${breached ? 'text-red-700' : 'text-ink'}`}>
              {mins.toLocaleString('en-PH')} min
            </span>
            <span className={`block font-sans text-[11px] ${breached ? 'font-semibold text-red-700' : 'text-[#55637A]'}`}>
              {breached ? 'Past time limit' : `${minutesText(mins)} left`}
            </span>
          </div>
        );
      },
    },
    {
      key: 'action',
      header: 'Action',
      width: '16%',
      align: 'right',
      render: (row) => {
        if (!row.can_open) {
          return <span className="font-sans text-[11px] text-[#64748B]">View only</span>;
        }
        const isHigh = row.level === 'HIGH';
        const actionMode = isHigh ? 'escalate' : 'inspect';
        return (
          <button
            type="button"
            data-testid={`late-risk-action-${actionMode}`}
            onClick={() => onSelectAction?.(row, actionMode)}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 font-sans text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon ${isHigh
              ? 'border-[#F3C5C5] bg-[#FDF2F2] text-pup-maroon hover:bg-[#F8EEEE]'
              : 'border-[#E2E8F0] bg-white text-[#202938] hover:bg-[#F8FAFC]'
              }`}
          >
            <span>{isHigh ? 'Review now' : 'Inspect'}</span>
            <span aria-hidden="true">&rsaquo;</span>
          </button>
        );
      },
    },
  ];

  return (
    <DataTable
      label="Open transactions, highest risk first"
      columns={columns}
      data={rows}
      keyExtractor={(row) => row.transaction_id}
      loading={loading}
      loadingMessage="Loading scores…"
      emptyVariant={emptyFiltered ? 'search' : 'success'}
      emptyTitle={emptyFiltered ? 'No Matching Open Transactions' : 'No Open Transactions'}
      emptyMessage={
        emptyFiltered
          ? 'No open transactions match your current search or risk level filter.'
          : 'No open transactions in this office.'
      }
      emptyActionLabel={emptyFiltered && onClearFilters ? 'Clear Filters' : null}
      onEmptyAction={emptyFiltered ? onClearFilters : null}
      minWidth="36rem"
      sort={sort}
      onSortChange={changeSort}
    />
  );
}

/**
 * Late-risk monitoring page:
 * 1. Top Control Bar (search, Office selector, one Risk Level dropdown with live counts, Super Admin Retrain).
 * 2. Full-width Ranked Open Transactions table. Neither the Scoring Model nor the "how is this calculated" panel
 *    has its own icon or right-side panel here any more - `onInfoChange` reports both up to the page header's one
 *    info popover instead (see app/late-risk/page.js and ScoringModelInfo.js), which has nowhere else to read them from.
 * 3. Slide-over Escalate / Inspect detail drawer for the selected transaction.
 * The four KPI summary containers remain omitted.
 */
export default function LateRiskSection({
  user,
  embedded = false,
  officeId: controlledOfficeId,
  scores: preloadedScores,
  loading: preloadedLoading = false,
  error: preloadedError = '',
  onInfoChange,
}) {
  const isAdmin = user?.role === ROLES.SUPER_ADMIN;
  const isExecutive = user?.role === ROLES.EXECUTIVE;
  const campus = isAdmin || isExecutive;
  const once = useSingleSubmit();

  const [offices, setOffices] = useState([]);
  const [officesLoaded, setOfficesLoaded] = useState(false);
  const [officeId, setOfficeId] = useState(isExecutive ? 'ALL' : (user?.officeId ?? ''));
  const [scores, setScores] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [training, setTraining] = useState(false);
  const [revision, setRevision] = useState(0);

  const [riskFilter, setRiskFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [detailTarget, setDetailTarget] = useState(null); // { item, mode: 'escalate' | 'inspect' }

  useEffect(() => {
    if (embedded || !campus) return undefined;
    let active = true;
    apiFetch(isExecutive ? `${OFFICES_API}?monitoring=true` : OFFICES_API).then(({ items }) => {
      if (!active) return;
      const available = isExecutive ? (items ?? []) : (items ?? []).filter((office) => office.is_active !== false);
      setOffices(available);
      setOfficesLoaded(true);
      if (!isExecutive) setOfficeId((current) => current || available[0]?.office_id || '');
    }).catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [embedded, campus, isExecutive]);

  useEffect(() => {
    if (embedded || !officeId || (officeId === 'ALL' && !officesLoaded)) return undefined;
    let active = true;
    const selected = officeId === 'ALL' ? offices : offices.filter((o) => o.office_id === officeId);
    const requests = officeId === 'ALL' ? selected : [{ office_id: officeId, office_name: selected[0]?.office_name }];
    const refresh = () => Promise.all(requests.map(async (office) => {
      const result = await apiFetch(`${API}?officeId=${encodeURIComponent(office.office_id)}`);
      return { ...result, items: (result.items ?? []).map((item) => ({ ...item, office_id: office.office_id, office_name: office.office_name })) };
    })).then((results) => {
      const data = officeId === 'ALL' ? combineCampusRisk(results) : results[0];
      if (active) { setScores({ officeId, data }); setError(''); }
    }).catch((failure) => { if (active) { setScores(null); setError(failure.message || 'Scores could not be loaded for all selected offices.'); } });
    // A hidden tab does not poll; coming back refreshes at once when the scores are older than one interval.
    const visible = () => document.visibilityState !== 'hidden';
    let lastLoad = Date.now();
    const run = () => { lastLoad = Date.now(); refresh(); };
    run();
    const timer = setInterval(() => { if (visible()) run(); }, 60_000);
    const onVisible = () => { if (visible() && Date.now() - lastLoad >= 60_000) run(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [embedded, officeId, revision, offices, officesLoaded]);

  async function retrain() {
    await once(async () => {
      setTraining(true);
      setError('');
      setNotice('');
      try {
        const result = await apiFetch(`${API}/retrain`, { method: 'POST' });
        setNotice(result.running ? 'Training is already running.' : result.model.method === 'trained' ? 'Training completed.' : 'Training finished with rule-based scoring.');
        setRevision((current) => current + 1);
      } catch (failure) {
        setError(failure.message);
      } finally {
        setTraining(false);
      }
    });
  }

  const activeOfficeId = embedded ? (controlledOfficeId ?? '') : officeId;
  const activeOfficeName = offices.find((o) => o.office_id === activeOfficeId)?.office_name || 'Assigned Office';
  const data = embedded ? preloadedScores : (scores?.officeId === activeOfficeId ? scores.data : null);
  const activeError = embedded ? preloadedError : error;
  const loading = embedded ? preloadedLoading : (Boolean(activeOfficeId) && !data && !activeError);

  useEffect(() => {
    onInfoChange?.({ model: data?.model ?? null, calculation: data?.calculations?.late_risk ?? null });
  }, [data?.model, data?.calculations?.late_risk, onInfoChange]);

  const counts = useMemo(() => {
    const items = data?.items ?? [];
    return {
      total: items.length,
      HIGH: items.filter((i) => i.level === 'HIGH').length,
      MEDIUM: items.filter((i) => i.level === 'MEDIUM').length,
      LOW: items.filter((i) => i.level === 'LOW').length,
    };
  }, [data]);

  const filteredItems = useMemo(() => {
    const raw = data?.items ?? [];
    const byLevel = riskFilter === 'ALL' ? raw : raw.filter((i) => i.level === riskFilter);
    const q = searchQuery.trim().toLowerCase();
    if (!q) return byLevel;
    return byLevel.filter((i) => (
      String(i.tracking_no ?? '').toLowerCase().includes(q)
      || String(i.service_name ?? '').toLowerCase().includes(q)
      || String(i.reason ?? '').toLowerCase().includes(q)
    ));
  }, [data?.items, riskFilter, searchQuery]);

  const shown = (n) => (data ? n.toLocaleString('en-PH') : '-');

  const riskOptions = [
    { id: 'ALL', label: 'All levels', count: shown(counts.total), testId: 'late-risk-open', dot: null },
    { id: 'HIGH', label: 'High chance', count: shown(counts.HIGH), testId: 'late-risk-high', dot: 'bg-red-600' },
    { id: 'MEDIUM', label: 'Medium chance', count: shown(counts.MEDIUM), testId: 'late-risk-medium', dot: 'bg-amber-500' },
    { id: 'LOW', label: 'Low chance', count: shown(counts.LOW), testId: 'late-risk-low', dot: 'bg-emerald-500' },
  ];

  return (
    <div className="space-y-4" data-testid="late-risk-section">
      {!embedded ? <ErrorBanner message={activeError} onDismiss={() => setError('')} /> : (activeError ? <p className="text-sm text-slate-600">{activeError}</p> : null)}
      {!embedded ? <StatusBanner variant="success" message={notice} onDismiss={() => setNotice('')} dismissAriaLabel="Dismiss message" /> : null}

      {/* 1. Shared full-width filter panel, with controls wrapping on narrow screens. */}
      <FilterBar
        label="Deadline risk controls"
        data-testid="late-risk-toolbar"
        actions={!embedded && isAdmin ? (
          <Button onClick={retrain} loading={training} loadingLabel="Training…" className="w-full sm:w-auto">
            Retrain
          </Button>
        ) : null}
      >
        <div className="w-full sm:w-56">
          <label htmlFor="late-risk-search" className="label">Search</label>
          <SearchInput
            id="late-risk-search"
            data-testid="late-risk-search"
            aria-label="Search tracking number or service"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        {!embedded && campus ? (
          <div className="w-full sm:w-56">
            <label htmlFor="late-risk-office" className="label">Office</label>
            <select
              id="late-risk-office"
              value={officeId}
              onChange={(event) => {
                setOfficeId(event.target.value);
                setDetailTarget(null);
              }}
              className="input select-chevron font-medium"
            >
              {isExecutive ? <option value="ALL">All offices</option> : <option value="" disabled>Select an office</option>}
              {offices.map((office) => (
                <option key={office.office_id} value={office.office_id}>
                  {office.office_name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="w-full sm:w-48">
          <span className="label">Risk level</span>
          <RiskLevelDropdown value={riskFilter} onChange={setRiskFilter} options={riskOptions} />
        </div>
      </FilterBar>

      {!activeOfficeId ? (
        <EmptyState role="status" surface="card" icon="building" title="Select an Office">
          {embedded ? 'Choose an office above to see its open transactions ranked by deadline risk.' : 'Select an office to see its open transactions ranked by risk.'}
        </EmptyState>
      ) : (
        /* 2. Full-Width Ranked Open Transactions (the Scoring Model panel that used to sit beside it is now the
           page header's info popover - see onInfoChange above and ScoringModelInfo.js). */
        <section
          aria-labelledby="ranked-open-tx-title"
          data-testid="late-risk-table-panel"
          className="min-w-0 space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-2xs sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 id="ranked-open-tx-title" className="font-sans text-base font-bold text-[#202938]">
                Ranked Open Transactions
              </h2>
              <span
                data-testid="late-risk-queue-count"
                className="inline-flex items-center rounded-md border border-[#E2E8F0] bg-[#F4F5F8] px-2 py-0.5 font-sans text-xs font-semibold tabular-nums text-[#64748B]"
              >
                Showing {filteredItems.length} of {counts.total}
              </span>
            </div>

            {data?.as_of ? (
              <p className="font-sans text-xs text-[#64748B]" data-testid="late-risk-timestamp">
                {data.stale ? 'Showing saved results as of ' : 'Results as of '}
                <time dateTime={data.as_of}>{formatDateTime(data.as_of)}</time>
              </p>
            ) : null}
          </div>

          <LateRiskTable
            data={data}
            loading={loading}
            showProbability={isAdmin}
            itemsOverride={filteredItems}
            totalCount={counts.total}
            filtered={riskFilter !== 'ALL' || Boolean(searchQuery.trim())}
            onClearFilters={() => {
              setRiskFilter('ALL');
              setSearchQuery('');
            }}
            onSelectAction={(row, mode) => setDetailTarget({ item: row, mode })}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3 font-sans text-xs text-[#55637A]">
            <span>Working-time counting pauses outside official campus hours and holidays.</span>
            <span>Click Review now or Inspect to view steps</span>
          </div>
        </section>
      )}

      {/* 3. Escalate / Inspect Slide-Over Transaction Detail Drawer */}
      <LateRiskDetailDrawer
        item={detailTarget?.item ?? null}
        mode={detailTarget?.mode ?? 'inspect'}
        officeName={detailTarget?.item?.office_name || activeOfficeName}
        asOf={data?.as_of ?? null}
        showProbability={isAdmin}
        isExecutive={isExecutive}
        onClose={() => setDetailTarget(null)}
      />
    </div>
  );
}
