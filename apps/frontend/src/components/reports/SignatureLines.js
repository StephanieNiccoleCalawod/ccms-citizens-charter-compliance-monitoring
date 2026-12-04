import { SIGNATURE_LINES } from '../../lib/ui/reports.js';

/**
 * AC-10: a blank line per signatory with their title below, no printed names. Shown on every report sheet.
 * The office report and the report-by-person sheet pass only `allOffices`, keeping the fixed "Office Head" /
 * "Super Admin" title and the blank (until confirmed, D3) "Noted by" line exactly as before.
 * UAT-06: the own transaction log instead passes `preparedByText` (the signed-in person's own name and role,
 * never typed) and `notedByTitle` (the server's own `header.noted_by.title`, null while the setting is off).
 */
export default function SignatureLines({ allOffices = false, preparedByText, notedByTitle, showNotedBy = true }) {
  const preparedBy = preparedByText !== undefined ? preparedByText : (allOffices ? SIGNATURE_LINES.preparedByAllOffices : SIGNATURE_LINES.preparedBy);
  const notedBy = notedByTitle !== undefined ? notedByTitle : SIGNATURE_LINES.notedBy;
  return (
    <div className="mt-8 grid gap-8 text-sm sm:grid-cols-2" data-testid="signature-lines">
      <div>
        <div className="h-10 border-b border-slate-400" />
        <p className="mt-1 font-semibold">{SIGNATURE_LINES.preparedByLabel}</p>
        {preparedBy ? <p className="text-slate-600">{preparedBy}</p> : null}
      </div>
      {showNotedBy ? (
        <div>
          <div className="h-10 border-b border-slate-400" />
          <p className="mt-1 font-semibold">{SIGNATURE_LINES.notedByLabel}</p>
          {notedBy ? <p className="text-slate-600">{notedBy}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
