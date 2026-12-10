'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ROLES } from 'ccms-shared/roles';
import { getCachedServices } from '../../lib/api/catalogue.js';
import { todayManila } from '../../lib/api/calendar.js';
import { formatDateRange } from '../../lib/ui/date-format.js';
import { getServiceDetail } from '../../lib/api/reports.js';
import { failureMessage } from '../../lib/ui/reports.js';
import { serviceFilterOptions } from '../../lib/ui/service-performance.js';
import {
  DEFAULT_SERVICE_DETAIL_PERIOD, SERVICE_DETAIL_PERIOD_CHOICES, serviceDetailErrors, serviceDetailRange,
} from '../../lib/ui/service-detail-report.js';
import { isTermChoice, termPeriodText } from '../../lib/ui/term-period.js';
import { usePersistentState } from '../../lib/ui/persistent-state.js';
import { setViewedReport } from '../../lib/ui/report-view-store.js';
import TermPeriodOptions, { useTerms } from '../forms/TermPeriodOptions.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import { FieldError, RequiredLegend, RequiredMark } from '../forms/Field.js';
import SearchableSelect from '../forms/SearchableSelect.js';

/**
 * UAT-05: the detail report of one service in one office for one period (Oversight reports/service-detail.js).
 * Office Head (own office) and Super Admin (any office) only - the server enforces this; this form only follows
 * it, the same way the office report's own fields do. Generating one navigates to the dedicated report page
 * (/reports/view, see ReportView.js and ServiceDetailSheet.js) instead of showing it here, so this form's own
 * fields are all that stays - kept, with `persistKey`, across that round trip.
 */
export default function ServiceDetailReport({ user, offices, hideHeading = false, compact = false, persistKey = 'default', formId, onStateChange, onGenerated }) {
  const router = useRouter();
  const termState = useTerms();
  const isSuperAdmin = user.role === ROLES.SUPER_ADMIN;
  const key = (name) => `service-detail-report:${persistKey}:${name}`;
  const [officeId, setOfficeId] = usePersistentState(key('officeId'), isSuperAdmin ? '' : (user.officeId ?? ''));
  const [serviceId, setServiceId] = usePersistentState(key('serviceId'), '');
  const [period, setPeriod] = usePersistentState(key('period'), DEFAULT_SERVICE_DETAIL_PERIOD);
  const [services, setServices] = usePersistentState(key('services'), []);
  const [state, setState] = usePersistentState(key('state'), { loading: false, error: '' });
  const [showErrors, setShowErrors] = useState(false);

  const effectiveOfficeId = isSuperAdmin ? officeId : (user.officeId ?? '');
  const serviceOptions = useMemo(() => serviceFilterOptions(services, effectiveOfficeId), [services, effectiveOfficeId]);
  const officeOptions = useMemo(() => [
    { value: '', label: 'Choose an office' },
    ...offices.map((office) => ({ value: office.office_id, label: office.office_name })),
  ], [offices]);
  const servicePickerOptions = useMemo(() => [
    { value: '', label: effectiveOfficeId ? 'Choose a service' : 'Choose an office first' },
    ...serviceOptions,
  ], [effectiveOfficeId, serviceOptions]);
  const errors = serviceDetailErrors({ officeId: effectiveOfficeId, serviceId, period });
  const today = todayManila();
  const range = serviceDetailRange(period, termState.terms, today);
  if (isTermChoice(period) && !range) errors.period = 'Choose an academic term.';
  else if (range?.from > today) errors.period = 'This academic term has not started yet.';
  const canSubmit = Object.keys(errors).length === 0;
  const previewText = range && range.from <= today ? (isTermChoice(period) ? termPeriodText(period, termState.terms, range.to) : formatDateRange(range.from, range.to)) : '';

  // The Service dropdown lists the active services of the chosen office; read once (every office's services -
  // there are too few services campus-wide for this to be worth filtering server-side per office change).
  useEffect(() => {
    let cancelled = false;
    getCachedServices().then((items) => !cancelled && setServices((items ?? []).filter((s) => s.is_active !== false))).catch(() => !cancelled && setServices([]));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setServices is stable (usePersistentState); read once
  }, []);

  useEffect(() => {
    onStateChange?.({ loading: state.loading, canSubmit });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onStateChange is a plain callback, not reactive state
  }, [state.loading, canSubmit]);

  // A service kept from a previous office no longer belongs to this one once the office changes.
  useEffect(() => {
    if (serviceId && !serviceOptions.some((o) => o.value === serviceId)) setServiceId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only reacts to the office/service list actually changing
  }, [serviceOptions]);

  async function run(event) {
    event.preventDefault();
    if (!canSubmit) { setShowErrors(true); document.getElementById(errors.officeId ? 'sdr-office' : errors.serviceId ? 'sdr-service' : 'sdr-period')?.focus(); return; }
    setState({ loading: true, error: '' });
    try {
      const report = await getServiceDetail({ officeId: effectiveOfficeId, serviceId, period });
      setState({ loading: false, error: '' });
      setViewedReport({ kind: 'service-detail', report, period, generatedBy: user.fullName });
      onGenerated?.();
      router.push('/reports/view');
    } catch (failure) {
      setState({ loading: false, error: failureMessage(failure) });
    }
  }

  return (
    <section className="space-y-3" aria-labelledby={hideHeading ? undefined : 'service-detail-report-heading'} aria-label={hideHeading ? 'Service detail report' : undefined} data-testid="service-detail-report">
      {hideHeading ? null : (
        <div className="print:hidden">
          <h2 id="service-detail-report-heading" className="text-base font-semibold text-slate-900">Service detail report</h2>
          <p className="text-sm text-slate-500">Every completed transaction of one service, with the monthly average.</p>
        </div>
      )}
      <form id={formId} onSubmit={run} noValidate className={`${compact ? '' : 'card p-4'} space-y-4 print:hidden`} aria-label="Service detail report">
        <RequiredLegend />
        <div className="flex flex-wrap gap-4">
          {isSuperAdmin ? (
            <div className="w-full sm:w-64">
              <label htmlFor="sdr-office" className="label">Office<RequiredMark /></label>
              <SearchableSelect
                id="sdr-office"
                options={officeOptions}
                value={officeId}
                onChange={(value) => { setOfficeId(value); setServiceId(''); }}
                placeholder="Choose an office"
                noMatchText="No office matches what you typed."
                clearable={false}
                required
                invalid={showErrors && !!errors.officeId} describedBy={showErrors && errors.officeId ? 'sdr-office-error' : undefined}
              />
              <FieldError id="sdr-office-error">{showErrors && errors.officeId}</FieldError>
            </div>
          ) : null}
          <div className="w-full sm:w-64">
            <label htmlFor="sdr-service" className="label">Service<RequiredMark /></label>
            <SearchableSelect
              id="sdr-service"
              options={servicePickerOptions}
              value={serviceId}
              onChange={setServiceId}
              placeholder={effectiveOfficeId ? 'Choose a service' : 'Choose an office first'}
              noMatchText="No service matches what you typed."
              disabled={!effectiveOfficeId}
              clearable={false}
              required
              invalid={showErrors && !!errors.serviceId} describedBy={showErrors && errors.serviceId ? 'sdr-service-error' : undefined}
            />
            <FieldError id="sdr-service-error">{showErrors && errors.serviceId}</FieldError>
          </div>
          <div className="w-full sm:w-64">
            <label htmlFor="sdr-period" className="label">Period<RequiredMark /></label>
            <select id="sdr-period" className="input select-chevron" value={period} onChange={(e) => setPeriod(e.target.value)} aria-invalid={showErrors && !!errors.period} aria-describedby={showErrors && errors.period ? 'sdr-period-error' : undefined}>
              {SERVICE_DETAIL_PERIOD_CHOICES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              <TermPeriodOptions terms={termState.terms} />
            </select>
            <FieldError id="sdr-period-error">{showErrors && errors.period}</FieldError>
          </div>
        </div>
        {previewText ? <p className="text-sm text-slate-600" data-testid="service-detail-preview">{previewText}</p> : null}
        {range?.shortened ? <p className="text-sm text-slate-600">This report includes records up to today.</p> : null}
      </form>
      <ErrorBanner message={state.error} onDismiss={() => setState((s) => ({ ...s, error: '' }))} />
    </section>
  );
}
