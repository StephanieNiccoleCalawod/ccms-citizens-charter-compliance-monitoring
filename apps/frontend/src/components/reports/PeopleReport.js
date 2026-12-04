'use client';

import { showActionFailure, showActionSuccess, showInvalidForm } from '../../lib/ui/action-result.js';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getPeopleReport } from '../../lib/api/reports.js';
import { todayManila } from '../../lib/api/calendar.js';
import { buildPeopleQuery, peopleFailureMessage, scopesFor } from '../../lib/ui/people-report.js';
import { reportDateErrors } from '../../lib/ui/report-dates.js';
import { formatDateRange } from '../../lib/ui/date-format.js';
import { FieldError } from '../forms/Field.js';
import { ROLES } from 'ccms-shared/roles';
import LockedNotice from '../access/LockedNotice.js';
import ErrorBanner from '../feedback/ErrorBanner.js';
import { canRequestAccess } from '../../lib/ui/access.js';
import DateHint from '../forms/DateHint.js';
import SearchableSelect from '../forms/SearchableSelect.js';
import { usePersistentState } from '../../lib/ui/persistent-state.js';
import { setViewedReport } from '../../lib/ui/report-view-store.js';

/**
 * S8-54 / S8-55 / S8-6x: reports for one office, one person, or every staff member of an office. The server decides
 * who may see which (Super Admin any office, Office Head their own office, Office Staff themselves). Generating one
 * navigates to the dedicated report page (/reports/view, see ReportView.js and PeopleReportSheet.js) instead of
 * showing it here, so this form's own fields are all that stays - kept, with `persistKey`, across that round trip.
 */
export default function PeopleReport({ user, offices, hideHeading = false, compact = false, persistKey = 'default', formId, onGenerated, onStateChange, saveDraft }) {
  const router = useRouter();
  const runningRef = useRef(false); // set at once, so a double click cannot send two requests before a render
  const scopes = scopesFor(user.role);
  const own = user.role === ROLES.OFFICE_STAFF;
  const today = todayManila();
  const key = (name) => `people-report:${persistKey}:${name}`;
  const [scope, setScope] = usePersistentState(key('scope'), scopes[0]?.value ?? 'person');
  const [officeId, setOfficeId] = usePersistentState(key('officeId'), user.role === ROLES.SUPER_ADMIN ? '' : (user.officeId ?? ''));
  const [personId, setPersonId] = usePersistentState(key('personId'), '');
  const [from, setFrom] = usePersistentState(key('from'), `${today.slice(0, 8)}01`);
  const [to, setTo] = usePersistentState(key('to'), today);
  const [people, setPeople] = usePersistentState(key('people'), []); // the roster for the person picker, read with the "every staff member" scope
  const [state, setState] = usePersistentState(key('state'), { loading: false, error: '', locked: false });
  const [showErrors, setShowErrors] = useState(false);
  const visiblePeople = useMemo(() => (user.role === ROLES.SUPER_ADMIN && !officeId ? [] : people), [user.role, officeId, people]);
  const officeOptions = useMemo(() => [
    { value: '', label: 'Choose an office' },
    ...offices.map((office) => ({ value: office.office_id, label: office.office_name })),
  ], [offices]);
  const peopleOptions = useMemo(() => [
    { value: '', label: 'Choose a person' },
    ...visiblePeople.map((person) => ({ value: person.person_id, label: person.person_name || 'Name not available' })),
  ], [visiblePeople]);

  // S8-6x: a Super Admin's "Whole office" has no office to pick - it is every office combined, so the field is
  // hidden rather than shown with nothing useful to choose (see buildPeopleQuery, which drops officeId the same way).
  const allOffices = user.role === ROLES.SUPER_ADMIN && scope === 'office';
  const officeName = allOffices ? 'All offices' : (offices.find((o) => o.office_id === (user.role === ROLES.SUPER_ADMIN ? officeId : user.officeId))?.office_name ?? '');
  const canSubmit = !buildPeopleQuery({ role: user.role, scope, officeId, personId, from, to, user }).error;
  const dateErrors = reportDateErrors({ from, to, today });
  const officeError = user.role === ROLES.SUPER_ADMIN && !allOffices && !officeId ? 'Choose an office.' : '';
  const personError = scope === 'person' && !own && !personId ? 'Choose a person.' : '';

  // Lets an external "Generate Report" button (the shared modal footer) show the same disabled-until-valid and
  // loading behaviour as the office report's, instead of only finding out it was missing an office after clicking.
  useEffect(() => {
    onStateChange?.({ loading: state.loading, canSubmit });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onStateChange is a plain callback, not reactive state
  }, [state.loading, canSubmit]);

  // The person picker lists the staff of the chosen office. It is read the same way as the report (server-checked).
  useEffect(() => {
    if (scope !== 'person' || own) return undefined;
    const office = user.role === ROLES.SUPER_ADMIN ? officeId : user.officeId;
    if (!office) return undefined;
    let cancelled = false;
    getPeopleReport({ scope: 'all_staff', officeId: office, from: today, to: today })
      .then((data) => !cancelled && setPeople((data.items ?? []).filter((p) => p.person_id)))
      .catch(() => !cancelled && setPeople([]));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setPeople is stable (usePersistentState)
  }, [scope, officeId, own, user, today]);

  async function run(event) {
    event.preventDefault();
    if (runningRef.current) return; // one request at a time (a double click or a second Enter sends nothing)
    const query = buildPeopleQuery({ role: user.role, scope, officeId, personId, from, to, user });
    if (query.error) {
      setShowErrors(true);
      const first = officeError ? 'pr-office' : dateErrors.from ? 'pr-from' : dateErrors.to ? 'pr-to' : 'pr-person';
      document.getElementById(first)?.focus();
      showInvalidForm({ title: 'Unable to generate report', focus: first });
      return;
    }
    runningRef.current = true;
    setState({ loading: true, error: '' });
    try {
      // A staff personal report is saved by Oversight first. The browser gives it only the date range; Oversight
      // gets the figures from Operations with the user's token, so the saved draft cannot be forged or reassigned.
      if (saveDraft) {
        const saved = await saveDraft({ from: query.from, to: query.to });
        setState({ loading: false, error: '' });
        onGenerated?.(saved);
        return;
      }
      const report = await getPeopleReport(query);
      const personName = visiblePeople.find((p) => p.person_id === personId)?.person_name ?? report?.items?.[0]?.person_name ?? '';
      setState({ loading: false, error: '' });
      setViewedReport({ kind: 'person', report, officeName, personName, generatedBy: user.fullName });
      onGenerated?.();
      // A preview (nothing saved): Done opens it.
      showActionSuccess({ title: 'Report generated', message: 'The report is ready. Select Done to open it.', onDone: () => router.push('/reports/view') });
    } catch (failure) {
      // No access shows the request-access notice in place; every failure is also said once in the result dialog.
      setState({ loading: false, error: '', locked: failure?.status === 403 });
      showActionFailure({
        title: 'Unable to generate report',
        err: failure,
        message: peopleFailureMessage(failure),
        // Reading the figures is safe to repeat; a staff draft refuses a second copy for the same dates (DRAFT_EXISTS).
        repeatable: true,
        retry: () => document.getElementById(formId)?.requestSubmit(),
        focus: 'pr-from',
      });
    } finally {
      runningRef.current = false;
    }
  }

  return (
    <section className="space-y-3" aria-labelledby={hideHeading ? undefined : 'people-report-heading'} aria-label={hideHeading ? 'Report by person' : undefined} data-testid="people-report">
      {hideHeading ? null : (
        <div className="print:hidden">
          <h2 id="people-report-heading" className="text-base font-semibold text-slate-900">Reports by person</h2>
          <p className="text-sm text-slate-500">See the work of your office, of one person, or of every staff member for the dates you choose.</p>
        </div>
      )}
      <form id={formId} onSubmit={run} noValidate className={`${compact ? '' : 'card p-4'} space-y-4 print:hidden`} aria-label="Report by person">
        {!own ? (
          <div className="w-full sm:w-64">
            <label htmlFor="pr-scope" className="label">Report for</label>
            <select id="pr-scope" className="input select-chevron" value={scope} onChange={(e) => {
              const next = e.target.value;
              setScope(next);
              setPersonId('');
              setState({ loading: false, error: '', locked: false });
              // "Whole office" has no office of its own to keep (see above) - clear it so a value chosen under
              // Every staff member/One person is never silently carried into an all-offices generate.
              if (next === 'office' && user.role === ROLES.SUPER_ADMIN) {
                setOfficeId('');
                setPeople([]);
              }
            }}>
              {scopes.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
        ) : null}
        {user.role === ROLES.SUPER_ADMIN && !allOffices ? (
          <div className="w-full sm:w-64">
            <label htmlFor="pr-office" className="label">Office</label>
            <SearchableSelect
              id="pr-office"
              options={officeOptions}
              value={officeId}
              onChange={(value) => { setOfficeId(value); setPersonId(''); setPeople([]); setState({ loading: false, error: '', locked: false }); }}
              placeholder="Choose an office"
              noMatchText="No office matches what you typed."
              clearable={false}
              invalid={showErrors && !!officeError} describedBy={showErrors && officeError ? 'pr-office-error' : undefined}
            />
            <FieldError id="pr-office-error">{showErrors && officeError}</FieldError>
          </div>
        ) : null}
        {scope === 'person' && !own ? (
          <div className="w-full sm:w-64">
            <label htmlFor="pr-person" className="label">Person</label>
            <SearchableSelect
              id="pr-person"
              options={peopleOptions}
              value={personId}
              onChange={(value) => { setPersonId(value); setState({ loading: false, error: '', locked: false }); }}
              placeholder="Choose a person"
              noMatchText="No person matches what you typed."
              clearable={false}
              invalid={showErrors && !!personError} describedBy={showErrors && personError ? 'pr-person-error' : undefined}
            />
            <FieldError id="pr-person-error">{showErrors && personError}</FieldError>
          </div>
        ) : null}
        <div className="flex gap-4">
          <div className="flex-1">
            <label htmlFor="pr-from" className="label">From</label>
            <input id="pr-from" type="date" className="input" value={from} max={to && to < today ? to : today} onChange={(e) => setFrom(e.target.value)} aria-invalid={showErrors && !!dateErrors.from} aria-describedby={showErrors && dateErrors.from ? 'pr-from-hint pr-from-error' : 'pr-from-hint'} />
            <DateHint id="pr-from-hint" />
            <FieldError id="pr-from-error">{showErrors && dateErrors.from}</FieldError>
          </div>
          <div className="flex-1">
            <label htmlFor="pr-to" className="label">To</label>
            <input id="pr-to" type="date" className="input" value={to} min={from || undefined} max={today} onChange={(e) => setTo(e.target.value)} aria-invalid={showErrors && !!dateErrors.to} aria-describedby={showErrors && dateErrors.to ? 'pr-to-hint pr-to-error' : 'pr-to-hint'} />
            <DateHint id="pr-to-hint" />
            <FieldError id="pr-to-error">{showErrors && dateErrors.to}</FieldError>
          </div>
        </div>
        {!dateErrors.from && !dateErrors.to ? <p className="text-sm text-slate-600">{formatDateRange(from, to)}</p> : null}
      </form>
      {state.locked && canRequestAccess(user.role)
        ? <LockedNotice permissionKey="REPORTS_PER_PERSON" role={user.role} />
        : <ErrorBanner message={state.error} onDismiss={() => setState((s) => ({ ...s, error: '' }))} />}
    </section>
  );
}
