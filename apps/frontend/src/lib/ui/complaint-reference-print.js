// DEF-09: "Print / Save" for a complaint reference. A hidden same-origin iframe holds a one-page sheet with only the reference and
// how to use it, so the browser's print dialog (and its "Save as PDF") shows nothing else from the page. Nothing is sent anywhere.
import { escapeHtml } from './rating-slip-print.js';

export const REFERENCE_PRINT_FRAME_ID = 'ccms-complaint-reference-print-frame';

/** The sheet as HTML. Every value is escaped; the reference is the only personal value on it. */
export function buildReferenceSheetHtml({ reference, filedOn = '', statusUrl = '' }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Complaint reference ${escapeHtml(reference)}</title>
    <style>
      @page { size: portrait; margin: 18mm; }
      body { font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #111827; margin: 0; }
      h1 { font-size: 20px; margin: 0 0 4px; }
      .sub { font-size: 13px; color: #374151; margin: 0 0 20px; }
      .box { border: 2px solid #92400e; border-radius: 8px; padding: 16px 20px; }
      .label { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #374151; margin: 0; }
      .ref { font-family: 'JetBrains Mono', 'Consolas', 'Courier New', monospace; font-size: 24px; font-weight: 700; margin: 6px 0 0; word-break: break-all; }
      ul { font-size: 13px; line-height: 1.6; padding-left: 18px; margin: 20px 0 0; }
    </style>
  </head>
  <body>
    <h1>Complaint reference number</h1>
    <p class="sub">PUP Quezon City · Citizen's Charter Compliance Monitoring System${filedOn ? ` · Filed ${escapeHtml(filedOn)}` : ''}</p>
    <div class="box">
      <p class="label">Reference number</p>
      <p class="ref">${escapeHtml(reference)}</p>
    </div>
    <ul>
      <li>Keep this number. You need it to check the status of your complaint.</li>
      <li>Check the status at ${escapeHtml(statusUrl || '/complaint/status')} and enter this number.</li>
      <li>Do not share this number with people who should not see your complaint.</li>
    </ul>
  </body>
</html>`;
}

export function removeReferencePrintFrame(doc = typeof document !== 'undefined' ? document : null) {
  doc?.getElementById?.(REFERENCE_PRINT_FRAME_ID)?.remove?.();
}

/** Opens the browser's print dialog for the sheet. Throws when there is no document (server render) or no reference. */
export function printReferenceSheet({ reference, filedOn = '', statusUrl = '', doc = typeof document !== 'undefined' ? document : null } = {}) {
  if (!doc?.body || !reference) throw new Error('Cannot print without a reference number.');
  removeReferencePrintFrame(doc);
  const iframe = doc.createElement('iframe');
  iframe.id = REFERENCE_PRINT_FRAME_ID;
  iframe.title = 'Complaint reference print preview';
  iframe.setAttribute?.('aria-hidden', 'true');
  iframe.tabIndex = -1;
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;';
  doc.body.appendChild(iframe);
  const frameDoc = iframe.contentDocument;
  const frameWin = iframe.contentWindow;
  if (!frameDoc || !frameWin) {
    removeReferencePrintFrame(doc);
    throw new Error('The print frame could not be created.');
  }
  frameDoc.open();
  frameDoc.write(buildReferenceSheetHtml({ reference, filedOn, statusUrl }));
  frameDoc.close();
  frameWin.addEventListener?.('afterprint', () => removeReferencePrintFrame(doc), { once: true });
  frameWin.focus?.();
  frameWin.print();
}
