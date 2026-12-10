// Mounted only on accomplishment and transaction reports. Other printable documents keep their own page setup.
export default function ReportPrintLayout({ landscape = false }) {
  return <style media="print">{`
    @page {
      size: A4 ${landscape ? 'landscape' : 'portrait'};
      margin: 0 0 6mm;
      @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8pt Inter, sans-serif; vertical-align: bottom; padding: 0 10mm 1mm 0; }
      @top-left { content: none; } @top-center { content: none; } @top-right { content: none; }
      @bottom-left { content: none; } @bottom-center { content: none; }
    }
    :where(body, body *):has(.report-print-area) > :not(:has(.report-print-area), .report-print-area, .print-header, .print-footer) { display: none !important; }
    body :has(.report-print-area) { display: block !important; position: static !important; margin: 0 !important; padding: 0 !important; min-height: 0 !important; height: auto !important; overflow: visible !important; }
    body .report-print-area { position: static; margin: 0 !important; }
    body .report-print-area section { break-inside: auto; }
    .report-print-area .card { border: 0; box-shadow: none; padding: 0; }
    body .report-print-area, body .report-print-area :is(h1, h2, h3), body .report-print-area .report-grid :is(th, td) { font-family: var(--font-sans), Arial, sans-serif !important; }
    .report-print-area thead th { text-align: left; }
    body .report-print-area section[aria-label="Service ratings"] { break-inside: avoid; }
    .report-print-area table[aria-label="Service ratings"] :is(tr, th, td) { height: auto !important; }
    .report-print-area table[aria-label="Service ratings"] :is(th, td) { padding: 3pt 4pt; font-size: 10pt; line-height: 1.2; }
    .report-print-area button { display: none; }
    .report-print-area th[scope=rowgroup] { break-after: avoid; }
  `}</style>;
}
