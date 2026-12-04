// The one column definition of each report table (December 4, 2026 report-table handoff). The on-screen preview, Print /
// Save as PDF and the Word file all render exactly these headings, cells, row order, missing-value markers and totals, so
// the three can never drift apart. CSV and Excel keep their own, more detailed column lists (the Report by Person detail is
// defined here as well; the Office Report detail stays in oversight-service csv.js).
//
// Pure: no database, no fetch, no clock. Dates are shown in Asia/Manila (fixed UTC+08:00, no daylight saving) with UTC
// arithmetic only, so the result never depends on the machine's own time zone.

/** The one marker for a value that does not exist (no record, no measured result, a figure older reports never stored). */
export const MISSING = '—';

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const pad = (n) => String(n).padStart(2, '0');
const lower = (v) => (v === null || v === undefined ? '' : String(v).toLowerCase());
const clock = (h24, m) => `${h24 % 12 === 0 ? 12 : h24 % 12}:${pad(m)} ${h24 >= 12 ? 'PM' : 'AM'}`;

function manilaParts(value) {
  if (value === null || value === undefined || value === '') return null;
  const ms = value instanceof Date ? value.getTime() : (typeof value === 'string' && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? Date.parse(value) : NaN);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms + MANILA_OFFSET_MS);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
}

/** An instant (ISO string with an offset, or a Date) -> '12/04/2026 10:58 PM' in Asia/Manila; '' when unreadable. */
export function manilaDateTime(value) {
  const p = manilaParts(value);
  return p ? `${pad(p.mo)}/${pad(p.d)}/${p.y} ${clock(p.h, p.mi)}` : '';
}

/** An instant -> '12/04/2026' (its Asia/Manila calendar day); '' when unreadable. */
export function manilaDate(value) {
  const p = manilaParts(value);
  return p ? `${pad(p.mo)}/${pad(p.d)}/${p.y}` : '';
}

/** 'YYYY-MM-DD HH:MM', already a Manila wall-clock value (Operations my-log stamps) -> '12/04/2026 10:58 PM'; '' otherwise. */
export function manilaStamp(value) {
  const m = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2}) ([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null;
  return m ? `${m[2]}/${m[3]}/${m[1]} ${clock(Number(m[4]), Number(m[5]))}` : '';
}

/** Working minutes -> '45 min' or '1 h 15 min' (the same wording as the screen's minutesText). */
export function minutesText(minutes) {
  const m = Math.round(Number(minutes));
  if (!Number.isFinite(m)) return MISSING;
  const h = Math.floor(m / 60);
  return h ? `${h} h ${m % 60} min` : `${m} min`;
}

const isNumber = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
/** 1250 -> '1,250'; nothing -> '—'. */
export const countText = (v) => (isNumber(v) ? Number(v).toLocaleString('en-PH') : MISSING);
/** 46.15 -> '46.2%' (at most one decimal). */
export const percentText = (v) => `${Number(v).toLocaleString('en-PH', { maximumFractionDigits: 1 })}%`;
/** '6 (46.2%)', or '—' when there is no count or no percentage (nothing measured, or an older report). */
export const countWithPercent = (count, percent) => (isNumber(count) && isNumber(percent) ? `${countText(count)} (${percentText(percent)})` : MISSING);

// ---------------------------------------------------------------------------------------------------------------------
// Office Accomplishment Report ("Service Transaction Report" in the Reports list)

export const OFFICE_REPORT_COLUMNS = Object.freeze([
  { key: 'service', heading: 'Service', align: 'left', width: 30 },
  { key: 'received', heading: 'Received', align: 'right', width: 10 },
  { key: 'on_time', heading: 'On time', align: 'right', width: 9 },
  { key: 'late', heading: 'Late', align: 'right', width: 8 },
  { key: 'on_time_rate', heading: 'On-time rate', align: 'right', width: 11 },
  { key: 'finished_early', heading: 'Finished early', align: 'right', width: 14 },
  { key: 'date_created', heading: 'Date created', align: 'left', width: 18 },
]);

/**
 * "Finished early" of one figures block: early completions out of completed transactions with a result (on time plus
 * late; early ones are also on time), from the frozen figures. A report published before this figure existed has no
 * `finished_early` and shows '—', as does a block with no completed transaction.
 */
export function finishedEarlyText(block) {
  const early = block?.finished_early;
  return early ? countWithPercent(early.count, early.percent) : MISSING;
}

/** A Super Admin's Whole Office report: every office combined, stored with office_id null (never just a missing field). */
export const isWholeOffice = (report) => report?.office_id === null;

/** The scope line under the title: "Whole Office", "<Office> · Whole Service" or "<Office> · <Service>". */
export function officeReportScope(report) {
  if (isWholeOffice(report)) return 'Whole Office';
  const office = typeof report?.office_name === 'string' && report.office_name.trim() ? report.office_name : 'Office name unavailable (historical record)';
  const service = report?.service_id ? (typeof report.service_name === 'string' && report.service_name.trim() ? report.service_name : 'Service name unavailable') : 'Whole Service';
  return `${office} · ${service}`;
}

/** The service label of one row: the Charter name, and for a Whole Office report (no office) the office it belongs to. */
export function officeReportServiceLabel(report, service) {
  const name = typeof service?.service_name === 'string' && service.service_name.trim() ? service.service_name : 'Service (name not available)';
  if (!isWholeOffice(report)) return name;
  const office = typeof service?.office_name === 'string' && service.office_name.trim() ? service.office_name : 'Office name not available';
  return `${office} — ${name}`;
}

/**
 * The notes under the Office Report table, the same on the screen, the printed page and the Word file. The second line is
 * the handoff's recommended note (Received is no longer On time + Late once Cancelled and Open now are only in CSV/Excel);
 * the PM has still to confirm its wording.
 */
export const OFFICE_REPORT_NOTES = Object.freeze([
  'Received counts transactions by start date; On time and Late count completed transactions by end date.',
  'Received includes cancelled and still-open transactions.',
  'Late includes transactions closed automatically after exceeding the standard.',
  'Finished early: completed before the limit. Early transactions are also counted in On time; the percentage is out of completed transactions with a result (on time plus late).',
  'Date created: when this report was generated (Asia/Manila). Every row of the report summarizes many transactions and shares that date.',
  'Cancelled, auto-closed, open, student registry and queue-wait figures are in the CSV and Excel downloads.',
]);

/**
 * The Office Report table: one row per service, then `Total (all services)`. Each service row summarizes many
 * transactions, so its Date created is the report's own saved generation date (the same on every row).
 */
export function officeReportTable(report) {
  const figures = report?.figures ?? {};
  const created = manilaDate(report?.generated_at) || MISSING;
  const cells = (label, b) => [
    label,
    countText(b?.received),
    countText(b?.results?.on_time),
    countText(b?.results?.late_total),
    isNumber(b?.results?.on_time_rate) ? percentText(b.results.on_time_rate) : 'No rate yet',
    finishedEarlyText(b),
    created,
  ];
  const rows = [
    ...(figures.services ?? []).map((s) => ({ key: String(s.service_id ?? s.service_name ?? ''), total: false, cells: cells(officeReportServiceLabel(report, s), s) })),
    { key: 'total', total: true, cells: cells('Total (all services)', figures.total ?? {}) },
  ];
  return { columns: OFFICE_REPORT_COLUMNS, headings: OFFICE_REPORT_COLUMNS.map((c) => c.heading), rows };
}

// ---------------------------------------------------------------------------------------------------------------------
// Report by Person (Staff Accomplishment Report)

const PERSON = { key: 'person', heading: 'Person', align: 'left' };
const OFFICE = { key: 'office', heading: 'Office', align: 'left' };
const PEOPLE_FIGURES = Object.freeze({
  handled: { key: 'handled', heading: 'Handled', align: 'right' },
  onTime: { key: 'on_time', heading: 'Finished on time', align: 'right' },
  early: { key: 'early', heading: 'Finished early', align: 'right' },
  late: { key: 'late', heading: 'Finished late', align: 'right' },
  typical: { key: 'typical', heading: 'Typical processing time', align: 'right' },
  paused: { key: 'paused', heading: 'Paused time', align: 'right' },
  autoClosed: { key: 'auto_closed', heading: 'Closed automatically', align: 'right' },
  cancelled: { key: 'cancelled', heading: 'Cancelled', align: 'right' },
  open: { key: 'open', heading: 'Open now', align: 'right' },
  rating: { key: 'rating', heading: 'Rating (answers)', align: 'right' },
  complaints: { key: 'complaints', heading: 'Complaints', align: 'right' },
});
const PRINT_FIGURES = ['handled', 'onTime', 'early', 'late', 'rating', 'complaints'];
const DETAIL_FIGURES = ['handled', 'onTime', 'early', 'late', 'typical', 'paused', 'autoClosed', 'cancelled', 'open', 'rating', 'complaints'];
const PEOPLE_WIDTHS = [24, 10, 13, 13, 11, 14, 15];
const PEOPLE_WIDTHS_WITH_OFFICE = [17, 17, 10, 11, 11, 9, 11, 14];

const ANY_OFFICE = 'All offices';

/** A Super Admin's "Whole office" report covers every office: the only scope that needs an Office column. */
export const peopleReportAllOffices = (report) => report?.scope === 'office' && report?.office_id === null;

/** Every figure of one person as text. Someone with no matching records keeps their name; every figure is '—'. */
export function peopleFigureTexts(item) {
  const m = item ?? {};
  if (!isNumber(m.handled) || Number(m.handled) === 0) return Object.fromEntries(Object.keys(PEOPLE_FIGURES).map((k) => [k, MISSING]));
  return {
    handled: countText(m.handled),
    // Finished on time and Finished early share one base: completed transactions with a measured result.
    onTime: countWithPercent(m.on_time, m.on_time_percent),
    early: countWithPercent(m.early, m.early_percent),
    late: countText(m.late),
    typical: isNumber(m.median_working_minutes) ? minutesText(m.median_working_minutes) : MISSING,
    paused: isNumber(m.paused_minutes) ? minutesText(m.paused_minutes) : MISSING,
    autoClosed: countText(m.auto_closed),
    cancelled: countText(m.cancelled),
    open: countText(m.open),
    rating: isNumber(m.rating_average) ? `${Number(m.rating_average).toFixed(1)} (${countText(m.rating_count)})` : MISSING,
    complaints: isNumber(m.linked_complaints) ? countText(m.linked_complaints) : MISSING,
  };
}

/**
 * The Report by Person table. `officeNames` maps an office id to its Core name (the screen's office catalogue); it is
 * only needed for the all-offices scope, where an Office column comes first and rows sort by Office, then Person.
 * Returns the print/Word/screen table (`columns`, `headings`, `rows`) and the CSV/Excel detail (`detail`).
 */
export function peopleReportTable(report, { officeNames } = {}) {
  const allOffices = peopleReportAllOffices(report);
  const officeOf = (item) => {
    // The anonymous "Other or former handlers" row (person_id null: people no longer on the roster) spans every office.
    if (item?.person_id === null) return ANY_OFFICE;
    const named = officeNames instanceof Map ? officeNames.get(lower(item?.office_id)) : null;
    const name = named ?? item?.office_name;
    return typeof name === 'string' && name.trim() ? name : 'Office name not available';
  };
  const personOf = (item) => (typeof item?.person_name === 'string' && item.person_name.trim() ? item.person_name : 'Name not available');
  const items = (report?.items ?? []).map((item) => ({ item, office: allOffices ? officeOf(item) : null, person: personOf(item) }))
    // The anonymous row comes last; then Office (all offices only), Person, and the person id.
    .sort((a, b) => (a.item.person_id === null) - (b.item.person_id === null)
      || (allOffices ? a.office.localeCompare(b.office) : 0) || a.person.localeCompare(b.person)
      || String(lower(a.item.person_id) ?? '').localeCompare(String(lower(b.item.person_id) ?? '')));
  const build = (figureKeys, widths) => {
    const columns = [...(allOffices ? [OFFICE] : []), PERSON, ...figureKeys.map((k) => PEOPLE_FIGURES[k])]
      .map((c, i) => ({ ...c, ...(widths ? { width: widths[i] } : {}) }));
    const rows = items.map(({ item, office, person }) => {
      const t = peopleFigureTexts(item);
      return { key: lower(item.person_id) || person, total: false, cells: [...(allOffices ? [office] : []), person, ...figureKeys.map((k) => t[k])] };
    });
    return { columns, headings: columns.map((c) => c.heading), rows };
  };
  return { allOffices, ...build(PRINT_FIGURES, allOffices ? PEOPLE_WIDTHS_WITH_OFFICE : PEOPLE_WIDTHS), detail: build(DETAIL_FIGURES, null) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Office Staff Transaction Report

export const TRANSACTION_REPORT_COLUMNS = Object.freeze([
  { key: 'tracking_no', heading: 'Transaction number', align: 'left', width: 26 },
  { key: 'service', heading: 'Service', align: 'left', width: 34 },
  { key: 'date_created', heading: 'Date created', align: 'left', width: 18 },
  { key: 'working_time', heading: 'Working time', align: 'right', width: 12 },
  { key: 'result', heading: 'Result', align: 'left', width: 10 },
]);

/**
 * The Result cell: 'Early', 'On time' or 'Late' for a completed transaction with a timing result (Early = finished on
 * time, before the limit); '—' for an open, cancelled or not-yet-computed one.
 */
const RESULT_TEXT = Object.freeze({ EARLY: 'Early', ON_TIME: 'On time', LATE: 'Late' });
export function transactionResultText(row) {
  return row?.status === 'COMPLETED' ? RESULT_TEXT[row.result] ?? MISSING : MISSING;
}

/**
 * The Transaction Report table, five columns, one row per transaction in the server's order. Date created is the
 * transaction's stored creation time in Asia/Manila (for a backdated transaction, when it was typed in, not its
 * back-dated start); '—' when it is not available (a legacy row, or a report saved before the field existed).
 */
export function transactionReportTable(report) {
  const rows = (report?.transactions ?? []).map((r, index) => ({
    key: `${r.tracking_no ?? 'row'}:${index}`,
    total: false,
    cells: [
      r.tracking_no ?? MISSING,
      r.service_name ?? MISSING,
      manilaStamp(r.created_manila) || MISSING,
      isNumber(r.working_minutes) ? minutesText(r.working_minutes) : MISSING,
      transactionResultText(r),
    ],
  }));
  return { columns: TRANSACTION_REPORT_COLUMNS, headings: TRANSACTION_REPORT_COLUMNS.map((c) => c.heading), rows };
}
