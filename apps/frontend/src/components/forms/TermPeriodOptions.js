'use client';

import { useEffect, useMemo, useState } from 'react';
import { loadTerms, loadTermsResult } from '../../lib/api/terms.js';
import { TERM_PREFIX, termChoices, termFullLabel } from '../../lib/ui/term-period.js';

/** The terms for a period selector, read once. `loaded` is false until the answer arrives. */
export function useTerms() {
  const [state, setState] = useState({ terms: [], loaded: false });
  useEffect(() => {
    let active = true;
    loadTerms().then((terms) => { if (active) setState({ terms, loaded: true }); });
    return () => { active = false; };
  }, []);
  return state;
}

/** Like useTerms, but also exposes a genuine fetch failure (AcademicTermSelect.js's loading/empty/error states). */
export function useTermsResult() {
  const [state, setState] = useState({ terms: [], loaded: false, error: false });
  useEffect(() => {
    let active = true;
    loadTermsResult().then(({ terms, error }) => { if (active) setState({ terms, loaded: true, error }); });
    return () => { active = false; };
  }, []);
  return state;
}

/**
 * The "Academic term" group of a period <select> (School year was removed from every report period dropdown - see
 * the Reports-module plan, decision 8). With no terms it is shown greyed out (the sentence that explains why is
 * TERMS_NOT_AVAILABLE, shown by the screen under the selector). Used as-is by ServiceDetailReport.js; the Office
 * Report and Transaction Report forms use the separate, two-dropdown AcademicTermField.js instead.
 */
export default function TermPeriodOptions({ terms, full = false }) {
  // full: the dashboards list each term by its whole name (without repeating the school year when the name has it).
  const { terms: termList } = useMemo(
    () => (full ? { terms: terms.map((t) => ({ value: `${TERM_PREFIX}${t.code}`, label: termFullLabel(t) })) } : termChoices(terms)),
    [terms, full],
  );
  return (
    <optgroup label="Academic term" disabled={termList.length === 0}>
      {termList.length ? termList.map((o) => <option key={o.value} value={o.value}>{o.label}</option>) : <option disabled>Not available yet</option>}
    </optgroup>
  );
}
