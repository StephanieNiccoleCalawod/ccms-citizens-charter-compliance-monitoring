'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ROLES } from 'ccms-shared/roles';
import { getMyLog, listPersonalReports } from '../../lib/api/reports.js';
import { todayManila } from '../../lib/api/calendar.js';
import { PERIOD_ANCHOR_HINT, PERIOD_TYPES_WITH_TERM, DEFAULT_PERIOD_TYPE, failureMessage, periodBounds } from '../../lib/ui/reports.js';
import { isTermChoice, termPeriodText } from '../../lib/ui/term-period.js';
import { myLogErrors } from '../../lib/ui/my-log.js';
import { setViewedReport } from '../../lib/ui/report-view-store.js';
import { usePersistentState } from '../../lib/ui/persistent-state.js';
import { formatDateRange } from '../../lib/ui/date-format.js';
import AcademicTermSelect from '../forms/AcademicTermSelect.js';
import { useTermsResult } from '../forms/TermPeriodOptions.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import { RequiredMark } from '../forms/Field.js';

/**
 * UAT-06 + the Reports-module plan: Office Staff's own Transaction Report. No office, person or service is picked
 * here - the server always answers with the signed-in account's own office and own rows, and 403s on anything
 * else; the office name is shown read-only. Period type is the full shared set (Weekly/Monthly/Half-year/Annual/
 * Custom dates/Academic term, no School year), defaulting to Half-year in Asia/Manila. Generating stays an
 * ephemeral preview (no record saved yet) - Save as draft and Publish live on the preview page itself
 * (ReportView.js's StaffTransactionReportView), not here.
 */
export default function MyLogReport({ user, offices = [], hideHeading = false, compact = false, persistKey = 'default', formId, onStateChange, onGenerated }) {
  const router = useRouter();
  const today = todayManila();
  const key = (name) => `my-log-report:${persistKey}:${name}`;
  const [periodType, setPeriodType] = usePersistentState(key('periodType'), DEFAULT_PERIOD_TYPE);
  const [date, setDate] = usePersistentState(key('date'), today);
  const [termValue, setTermValue] = usePersistentState(key('termValue'), '');
  const [customFrom, setCustomFrom] = usePersistentState(key('from'), today);
  const [customTo, setCustomTo] = usePersistentState(key('to'), today);
  const [state, setState] = useState({ loading: false, error: '' });
  const termState = useTermsResult();

  const officeName = offices.find((o) => String(o.office_id).toLowerCase() === String(user?.officeId ?? '').toLowerCase())?.office_name ?? '';

  const isCustom = periodType === 'custom';
  const isTerm = periodType === 'academic_term';
  const chosenTerm = isTerm && isTermChoice(termValue) ? termState.terms.find((t) => `term:${t.code}` === termValue) : null;
  const bounds = !isCustom && !isTerm ? periodBounds(periodType, date) : null;
  const from = isCustom ? customFrom : isTerm ? (chosenTerm?.from ?? '') : (bounds?.from ?? '');
  const to = isCustom ? customTo : isTerm ? (chosenTerm?.to ?? '') : (bounds?.to ?? '');

  function setPeriodTypeField(value) {
    setPeriodType(value);
    if (value !== 'academic_term') setTermValue(''); // Reports-module plan: clear the selected term when switching period types
  }

  const errors = isTerm
    ? (chosenTerm ? {} : { term: 'Choose an academic term.' })
    : myLogErrors({ from, to });
  const canSubmit = Object.keys(errors).length === 0;

  // Lets the shared Generate Report modal footer show the same disabled-until-valid and loading behaviour as
  // the office report's, the same way PeopleReport's and ServiceDetailReport's onStateChange do.
  useEffect(() => {
    onStateChange?.({ loading: state.loading, canSubmit });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onStateChange is a plain callback, not reactive state
  }, [state.loading, canSubmit]);

  async function run(event) {
    event.preventDefault();
    if (!canSubmit) return;
    setState({ loading: true, error: '' });
    try {
      if (user.role === ROLES.OFFICE_STAFF) {
        const existing = await listPersonalReports({ kind: 'transaction', status: 'DRAFT', from, to, pageSize: 1 });
        const draft = existing?.items?.[0] ?? null;
        if (draft) {
          const foundOffice = offices.find((o) => String(o.office_id).toLowerCase() === String(draft.office_id ?? user?.officeId ?? '').toLowerCase());
          setState({ loading: false, error: '' });
          setViewedReport({
            kind: 'staff-transaction',
            report: draft.figures ?? draft.report,
            officeName: foundOffice?.office_name ?? officeName ?? '',
            persisted: { reportId: draft.report_id, status: draft.status, publishedAt: draft.published_at },
          });
          onGenerated?.();
          router.push(`/reports/view?personal=${encodeURIComponent(draft.report_id)}`);
          return;
        }
      }
      const report = await getMyLog({ from, to });
      const foundOffice = offices.find((o) => String(o.office_id).toLowerCase() === String(report?.header?.office_id ?? user?.officeId ?? '').toLowerCase());
      setState({ loading: false, error: '' });
      setViewedReport({
        kind: user.role === ROLES.OFFICE_STAFF ? 'staff-transaction' : 'my-log',
        report,
        officeName: foundOffice?.office_name ?? '',
      });
      onGenerated?.();
      router.push(`/reports/view?kind=transaction&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    } catch (failure) {
      setState({ loading: false, error: failureMessage(failure) });
    }
  }

  return (
    <section className="space-y-3" aria-labelledby={hideHeading ? undefined : 'my-log-report-heading'} aria-label={hideHeading ? 'Transaction Report' : undefined} data-testid="my-log-report">
      {hideHeading ? null : (
        <div className="print:hidden">
          <h2 id="my-log-report-heading" className="text-base font-semibold text-slate-900">Transaction Report</h2>
          <p className="text-sm text-slate-500">Only the transactions you started or ended, for the dates you choose.</p>
        </div>
      )}
      <form id={formId} onSubmit={run} className={`${compact ? '' : 'card p-4'} space-y-4 print:hidden`} aria-label="Transaction Report">
        <div>
          <span className="label">Office</span>
          <p className="text-sm text-slate-900" data-testid="my-log-office">{officeName || '—'}</p>
        </div>
        <div className="w-full sm:w-64">
          <label htmlFor="mlr-period" className="label">Period type<RequiredMark /></label>
          <select id="mlr-period" className="input select-chevron" value={periodType} onChange={(e) => setPeriodTypeField(e.target.value)} data-testid="my-log-period-type">
            {PERIOD_TYPES_WITH_TERM.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </div>
        {isTerm ? (
          <>
            <AcademicTermSelect id="mlr-term" terms={termState.terms} loaded={termState.loaded} error={termState.error} value={termValue} onChange={setTermValue} />
            <div className="flex gap-4">
              <div className="flex-1">
                <label htmlFor="mlr-term-from" className="label">From<RequiredMark /></label>
                <input id="mlr-term-from" type="date" className="input" value={chosenTerm?.from ?? ''} readOnly aria-readonly="true" aria-describedby="mlr-term-from-hint" />
                <p id="mlr-term-from-hint" className="mt-1 text-xs text-slate-500">Set by the selected academic term.</p>
              </div>
              <div className="flex-1">
                <label htmlFor="mlr-term-to" className="label">To<RequiredMark /></label>
                <input id="mlr-term-to" type="date" className="input" value={chosenTerm?.to ?? ''} readOnly aria-readonly="true" aria-describedby="mlr-term-to-hint" />
                <p id="mlr-term-to-hint" className="mt-1 text-xs text-slate-500">Set by the selected academic term.</p>
              </div>
            </div>
          </>
        ) : (
          <div className="flex gap-4">
            <div className="flex-1">
              <label htmlFor="mlr-from" className="label">From<RequiredMark /></label>
              {isCustom ? (
                <input id="mlr-from" type="date" className="input" aria-describedby="mlr-from-hint" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} />
              ) : (
                <input id="mlr-from" type="date" className="input" aria-describedby="mlr-from-hint" value={date} onChange={(e) => setDate(e.target.value)} />
              )}
              <p id="mlr-from-hint" className="mt-1 text-xs text-slate-500">{isCustom ? 'MM/DD/YYYY' : PERIOD_ANCHOR_HINT[periodType]}</p>
            </div>
            <div className="flex-1">
              <label htmlFor="mlr-to" className="label">To<RequiredMark /></label>
              {isCustom ? (
                <input id="mlr-to" type="date" className="input" aria-describedby="mlr-to-hint" value={customTo} min={customFrom || undefined} onChange={(e) => setCustomTo(e.target.value)} />
              ) : (
                <input id="mlr-to" type="date" className="input" aria-describedby="mlr-to-hint" value={to} disabled />
              )}
              <p id="mlr-to-hint" className="mt-1 text-xs text-slate-500">{isCustom ? 'MM/DD/YYYY' : 'The end date is automatically calculated based on the selected period.'}</p>
            </div>
          </div>
        )}
        {!isCustom && !isTerm && bounds ? <p className="text-sm text-slate-600" data-testid="my-log-generate-preview">{formatDateRange(bounds.from, bounds.to)}</p> : null}
        {isTerm && chosenTerm ? <p className="text-sm text-slate-600" data-testid="my-log-generate-preview">{termPeriodText(termValue, termState.terms)}</p> : null}
      </form>
      <ErrorBanner message={state.error} onDismiss={() => setState((s) => ({ ...s, error: '' }))} />
    </section>
  );
}
