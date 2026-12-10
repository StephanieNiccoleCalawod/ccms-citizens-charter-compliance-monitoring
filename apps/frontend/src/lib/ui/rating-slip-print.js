// Dedicated isolated print document for the one-time citizen rating slip on Transactions -> TransactionDetail.
// Printing via a hidden iframe keeps the slip in normal static document flow on a plain white sheet with
// @page { size: portrait; margin: 0; }, avoiding fixed-modal multi-page repetition and browser header/footer text.
import QRCode from 'qrcode';
import { ratingLink, ratingPlainLink, showCode } from './ratings.js';

export const RATING_SLIP_PRINT_FRAME_ID = 'ccms-rating-slip-print-frame';
export const RATING_SLIP_QR_SIZE = 240;
export const RATING_QR_OPTIONS = Object.freeze({
  margin: 1,
  errorCorrectionLevel: 'M',
  color: { dark: '#000000', light: '#FFFFFF' },
});

export function buildRatingQrDataUrl(value, size = 128) {
  return QRCode.toDataURL(value, { width: size, ...RATING_QR_OPTIONS });
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// The slip shares the app's official PUP QC letterhead (see PrintLetterhead.js / globals.css): same wording,
// same seal/Bagong Pilipinas/accreditation artwork, served from /public so the iframe (same origin, no `src`)
// can load them by absolute path. Landscape, one page, no outer box around the slip body itself.
export function buildRatingSlipHtml({ formattedCode, plainLink, qrDataUrl }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title></title>
    <style>
      /* margin: 0 on purpose, same reasoning as the shared report print CSS (globals.css): a non-zero @page
         margin leaves Chrome room to draw its own date/title/URL/page-number text, even with the letterhead
         covering the content area. The slip's own visual margins come from the body padding below instead. */
      @page {
        size: portrait;
        margin: 0;
      }
      *, *::before, *::after {
        box-sizing: border-box;
      }
      html, body {
        margin: 0;
        width: 100%;
        background: #ffffff;
        color: #0f172a;
        font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      /* The fixed letterhead paints over normal flow content wherever they overlap (fixed/positioned boxes stack
         above static ones regardless of source order), so the body needs padding clear of it, not just the @page
         margin - the margin only offsets the page's content box from the physical edge, it does not also leave
         room between the fixed header/footer (which live inside that content box) and the slip itself. */
      body {
        padding: 36mm 10mm 34mm;
      }
      .print-header, .print-footer {
        position: fixed;
        left: 0;
        right: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12pt;
        background: #fff;
      }
      .print-header {
        top: 0;
        padding: 6mm 10mm 3mm;
      }
      .print-header::after, .print-footer::before {
        content: '';
        position: absolute;
        left: 10mm;
        right: 10mm;
        border-bottom: 0.5pt solid #A6A6A6;
      }
      .print-header::after { bottom: 0; }
      .print-footer::before { top: 0; }
      .print-footer {
        bottom: 0;
        padding: 3mm 10mm 5mm;
      }
      .print-header-left {
        display: flex;
        align-items: center;
        gap: 8pt;
      }
      .print-header-seal {
        height: 23mm; width: 23mm;
        object-fit: contain;
      }
      .print-header-text p {
        margin: 0;
        line-height: 1.05; color: #000; font-family: Cambria, Georgia, serif;
      }
      .print-header-republic { font-size: 9pt; font-weight: 400; }
      .print-header-university { font-size: 10pt; font-weight: 700; }
  .print-header-university .initial { font-size: 13pt; }
      .print-header-office { font-size: 10pt; font-weight: 400; }
      .print-header-campus { font-size: 13pt; font-weight: 700; }
      .print-header-bagong {
        height: 22mm; width: auto;
        object-fit: contain;
      }
      .print-footer-left p {
        margin: 0;
        line-height: 1.3;
        font-family: Arial, sans-serif; font-size: 7pt; color: #000;
      }
      .print-footer-left .print-footer-tagline { font-family: "Times New Roman", serif; font-size: 12pt; line-height: 1.1; margin-top: 2pt; }
  .print-footer-tagline .initial { font-size: 14pt; }
      .print-footer-marks {
        height: auto; width: 85mm;
        object-fit: contain;
      }
      .rating-slip-sheet {
        display: block;
        position: static;
        width: 100%;
        max-width: none;
        margin: 0;
        padding: 0;
        background: #ffffff;
        border: 0;
        box-shadow: none;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .rating-slip-heading {
        margin: 0;
        padding: 3mm 5mm;
        background: #800000;
        color: #ffffff;
        font-size: 17px;
        font-weight: 700;
        letter-spacing: 0.06em;
        line-height: 1.3;
        text-transform: uppercase;
      }
      .rating-slip-instructions {
        margin: 6mm 0 0;
        font-size: 17px;
        line-height: 1.55;
        color: #1e293b;
      }
      .rating-slip-body {
        margin-top: 8mm;
        display: flex;
        align-items: center;
        gap: 10mm;
        padding: 8mm;
        background: #FBF2F2;
        border: 1px solid #d9c2c2;
      }
      .rating-slip-qr {
        display: block;
        width: 240px;
        height: 240px;
        flex-shrink: 0;
        background: #ffffff;
        padding: 6px;
      }
      .rating-slip-code {
        margin: 0;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
        font-size: 30px;
        font-weight: 700;
        letter-spacing: 0.1em;
        color: #0f172a;
      }
      .rating-slip-link {
        margin: 6px 0 0;
        font-size: 17px;
        line-height: 1.4;
        word-break: break-all;
        color: #1e293b;
      }
    </style>
  </head>
  <body>
    <div class="print-header" data-testid="print-letterhead-header">
      <div class="print-header-left">
        <img class="print-header-seal" src="/pup-logo.png" alt="" />
        <div class="print-header-text">
          <p class="print-header-republic">REPUBLIC OF THE PHILIPPINES</p>
          <p class="print-header-university"><span class="initial">P</span>OLYTECHNIC <span class="initial">U</span>NIVERSITY OF THE <span class="initial">P</span>HILIPPINES</p>
          <p class="print-header-office">OFFICE OF THE VICE PRESIDENT FOR CAMPUSES</p>
          <p class="print-header-campus">QUEZON CITY CAMPUS</p>
        </div>
      </div>
      <img class="print-header-bagong" src="/1280px-Bagong_Pilipinas_Logo.svg.png" alt="" />
    </div>
    <main class="rating-slip-sheet" data-testid="rating-slip">
      <h2 class="rating-slip-heading">Tell us how we served you</h2>
      <p class="rating-slip-instructions">Scan the code, or go to the link below and type your one-time code. It works once. We do not ask for your name or a comment.</p>
      <div class="rating-slip-body">
        <img class="rating-slip-qr" src="${escapeHtml(qrDataUrl)}" width="240" height="240" alt="QR code that opens the rating page with your code filled in" data-testid="rating-qr" />
        <div>
          <p class="rating-slip-code" data-testid="rating-slip-code">${escapeHtml(formattedCode)}</p>
          <p class="rating-slip-link" data-testid="rating-slip-link">${escapeHtml(plainLink)}</p>
        </div>
      </div>
    </main>
    <div class="print-footer" data-testid="print-letterhead-footer">
      <div class="print-footer-left">
        <p>PUP Quezon City Campus, Don Fabian, Commonwealth, Quezon City 1121</p>
        <p>Land Line: 632 89527818 Email: quezoncity@pup.edu.ph</p>
        <p>Website: www.pup.edu.ph | Inquiries: https://bit.ly/PUPSINTA</p>
        <p class="print-footer-tagline"><span class="initial">A</span> <span class="initial">L</span>EADING <span class="initial">C</span>OMPREHENSIVE<br /><span class="initial">P</span>OLYTECHNIC <span class="initial">U</span>NIVERSITY <span class="initial">I</span>N <span class="initial">A</span>SIA</p>
      </div>
      <img class="print-footer-marks" src="/pup-accreditation-marks.png" alt="" />
    </div>
  </body>
</html>`;
}

export function removeRatingSlipPrintFrame(doc = typeof document !== 'undefined' ? document : null) {
  doc?.getElementById?.(RATING_SLIP_PRINT_FRAME_ID)?.remove?.();
}

async function waitForPrintPaint(frameDoc, frameWin) {
  // Wait on every image - the rating QR plus the letterhead's seal, Bagong Pilipinas and accreditation artwork -
  // so none of them are still blank when window.print() captures the page.
  const images = Array.from(frameDoc?.querySelectorAll?.('img') ?? []);
  await Promise.all(images.map((img) => {
    if (typeof img.decode === 'function') return img.decode().catch(() => {});
    if (img.complete) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => resolve();
      img.addEventListener?.('load', done, { once: true });
      img.addEventListener?.('error', done, { once: true });
      setTimeout(done, 500);
    });
  }));
  const nextFrame = () => new Promise((resolve) => {
    if (typeof frameWin?.requestAnimationFrame === 'function') {
      frameWin.requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 16);
    }
  });
  await nextFrame();
  await nextFrame();
}

export async function printRatingSlip({
  origin,
  code,
  qrDataUrl = '',
  generateQr = buildRatingQrDataUrl,
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  if (!doc?.body || !origin || !code) {
    throw new Error('Cannot print rating slip without a rating code and site origin.');
  }
  const fullLink = ratingLink(origin, code);
  const plainLink = ratingPlainLink(origin);
  const formattedCode = showCode(code);
  const resolvedQr = qrDataUrl || (await generateQr(fullLink, RATING_SLIP_QR_SIZE));
  if (!resolvedQr) {
    throw new Error('The QR code is not ready to print yet.');
  }

  removeRatingSlipPrintFrame(doc);

  const iframe = doc.createElement('iframe');
  iframe.id = RATING_SLIP_PRINT_FRAME_ID;
  iframe.title = 'Rating slip print preview';
  iframe.setAttribute?.('aria-hidden', 'true');
  iframe.tabIndex = -1;
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;';
  doc.body.appendChild(iframe);

  const frameDoc = iframe.contentDocument;
  const frameWin = iframe.contentWindow;
  if (!frameDoc || !frameWin) {
    removeRatingSlipPrintFrame(doc);
    throw new Error('The print frame could not be created.');
  }

  frameDoc.open();
  frameDoc.write(buildRatingSlipHtml({ formattedCode, plainLink, qrDataUrl: resolvedQr }));
  frameDoc.close();

  await waitForPrintPaint(frameDoc, frameWin);

  frameWin.addEventListener?.('afterprint', () => removeRatingSlipPrintFrame(doc), { once: true });
  frameWin.focus?.();
  frameWin.print();
}
