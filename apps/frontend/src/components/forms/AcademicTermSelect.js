'use client';

import { useMemo } from 'react';
import { termChoices } from '../../lib/ui/term-period.js';
import { RequiredMark } from './Field.js';

/**
 * The second, separate dropdown that appears beside "Period type" once "Academic term" is chosen there (Reports-
 * module plan, decision 8) - not a nested optgroup inside the Period type select, the way the Dashboard/Home and
 * Service detail period pickers (TermPeriodOptions.js) still work. Shows loading, empty and error states; a valid
 * term must be chosen before the report can be generated (the caller's own validation enforces this - see
 * generateErrors/myLogErrors), since this field carries no useful default.
 */
export default function AcademicTermSelect({ id, terms, loaded, error, value, onChange, invalid = false, describedBy }) {
  const { terms: termList } = useMemo(() => termChoices(terms ?? []), [terms]);
  const disabled = !loaded || !!error || termList.length === 0;
  return (
    <div className="w-full sm:w-64">
      <label htmlFor={id} className="label">Academic term<RequiredMark /></label>
      <select id={id} className="input select-chevron" value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} aria-invalid={invalid || undefined} aria-describedby={describedBy} data-testid="academic-term-select">
        <option value="">{!loaded ? 'Loading…' : error ? 'Could not load terms' : termList.length === 0 ? 'Not available yet' : 'Choose a term'}</option>
        {termList.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {error ? <p className="mt-1 text-xs text-red-600" data-testid="academic-term-error">The academic terms could not be loaded right now. Please try again.</p> : null}
    </div>
  );
}
