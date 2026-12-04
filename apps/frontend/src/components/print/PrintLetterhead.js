// The one official PUP Quezon City letterhead (header + footer), shared by every print/PDF output in the app
// (reports, slips, logs). Rendered only in print (`hidden print:block`), as fixed page furniture: `.print-header`
// and `.print-footer` are pinned to the top/bottom of each printed page in Chrome, and `@page` (globals.css)
// reserves matching space so the document body never overlaps them. Wording and artwork mirror the approved
// PUP QC letterhead file (seal + Bagong Pilipinas mark in the header; contact block + accreditation marks in the
// footer) - do not reword these lines without checking that file.
export function PrintHeader() {
  return (
    <div className="print-header hidden print:flex" data-testid="print-letterhead-header">
      <div className="print-header-left">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/pup-logo.png" alt="" className="print-header-seal" />
        <div className="print-header-text">
          <p className="print-header-republic">REPUBLIC OF THE PHILIPPINES</p>
          <p className="print-header-university"><span className="initial">P</span>OLYTECHNIC <span className="initial">U</span>NIVERSITY OF THE <span className="initial">P</span>HILIPPINES</p>
          <p className="print-header-office">OFFICE OF THE VICE PRESIDENT FOR CAMPUSES</p>
          <p className="print-header-campus">QUEZON CITY CAMPUS</p>
        </div>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/1280px-Bagong_Pilipinas_Logo.svg.png" alt="" className="print-header-bagong" />
    </div>
  );
}

export function PrintFooter() {
  return (
    <div className="print-footer hidden print:flex" data-testid="print-letterhead-footer">
      <div className="print-footer-left">
        <p>PUP Quezon City Campus, Don Fabian, Commonwealth, Quezon City 1121</p>
        <p>Land Line: 632 89527818 Email: quezoncity@pup.edu.ph</p>
        <p>Website: www.pup.edu.ph | Inquiries: https://bit.ly/PUPSINTA</p>
        <p className="print-footer-tagline"><span className="initial">A</span> <span className="initial">L</span>EADING <span className="initial">C</span>OMPREHENSIVE<br /><span className="initial">P</span>OLYTECHNIC <span className="initial">U</span>NIVERSITY <span className="initial">I</span>N <span className="initial">A</span>SIA</p>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/pup-accreditation-marks.png" alt="" className="print-footer-marks" />
    </div>
  );
}

/** Both pieces together, for callers that just want the letterhead dropped in once (reports, slips). */
export default function PrintLetterhead() {
  return (
    <>
      <PrintHeader />
      <PrintFooter />
    </>
  );
}
