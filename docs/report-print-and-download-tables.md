# CCCMS Reports: Print, PDF, CSV, Excel, and Word Table Specification

This reference documents the exact table structures, column orders, formatting rules, scope behavior, inclusion criteria, print/PDF pagination, and source paths implemented across the CCCMS Reports module for **Super Admin**, **Office Head**, and **Office Staff** (with brief notes on **Executive** where relevant).

All example values in this document are synthetic sample values.

---

## 1. Architecture Overview & Export Pipelines

CCMS produces report tables through three distinct pipelines depending on report type and output format:

| Pipeline | Reports Covered | Formats | Mechanism & Entry Points |
| --- | --- | --- | --- |
| **Browser Print / Save as PDF** | All report sheets rendered at `/reports/view` | Print / Save as PDF | `window.print()` styled by `@media print` and `@page` in `apps/frontend/src/app/globals.css`, rendering `.report-print-area` with the shared fixed letterhead (`apps/frontend/src/components/print/PrintLetterhead.js`, mounted in `apps/frontend/src/app/layout.js`). On screen and in print, `.th` applies CSS `text-transform: uppercase` visually while DOM text preserves mixed-case labels. |
| **Server-side Export (`oversight-service`)** | **Office Report** | `.csv`, `.xlsx`, `.docx` | Saved reports: `GET /api/logs/reports/:id/export.{csv,xlsx,docx}` via `loadReportForExport()` (`apps/oversight-service/src/modules/reports/export-access.js`). Unsaved previews: `POST /api/logs/reports/preview-export` (`apps/oversight-service/src/app/api/reports/preview-export/route.js`) using an HMAC-signed `previewToken` valid for 1 hour. Rendered by `csv.js`, `xlsx.js` (`write-excel-file/node`), `docx.js` (`docx`), and `report-text.js`. |
| **Server-side CSV Export (`oversight-service`)** | **Service Detail Report** | `.csv` | `GET /api/logs/reports/service-detail?...&format=csv` via `apps/oversight-service/src/modules/reports/service-detail.js`. No `.xlsx` or `.docx` handlers exist. |
| **Client-side Export (`frontend`)** | **Report by Person**, **Transaction Report** | `.csv`, `.xlsx`, `.docx` | Built in-browser from the active report payload in `apps/frontend/src/lib/ui/report-download.js` (`personExport()`, `transactionExport()`, `exportCsv()`, `exportBlob()`, `downloadReportFile()`) using `write-excel-file/browser` and `docx`, triggered from `apps/frontend/src/components/reports/DownloadReportMenu.js`. |

---

## 2. Master Matrix: Report Type, Role, Scope, and Supported Formats

The `/reports` page (`apps/frontend/src/components/reports/ReportsPage.js`) opens a shared **Generate Report** modal whose **Report Type** dropdown offers:
- **Super Admin** and **Office Head**: `Office Report` and `Report by Person`.
- **Office Staff**: `Transaction Report` (single option; selector hidden).

| Report Type | Role | UI Scope Label | What the Scope Means for This Role | Print / PDF | CSV (`.csv`) | Excel (`.xlsx`) | Word (`.docx`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Report by Person** (`Staff Accomplishment Report`) | **Super Admin** | `Whole office` | Hides the `Office` picker (`allOffices = true`) and sends `scope=office&whole_office=true`. Aggregates active `OFFICE_HEAD` and `OFFICE_STAFF` accounts across **all offices** campus-wide (`All offices`). | Yes | Yes | Yes | Yes |
| **Report by Person** | **Super Admin** | `Every staff member (one row each)` | Requires picking one named office in `Office` (`scope=all_staff&office_id=<uuid>`). Lists active `OFFICE_HEAD` and `OFFICE_STAFF` accounts in that office, one row per person. | Yes | Yes | Yes | Yes |
| **Report by Person** | **Super Admin** | `One person` | Requires picking one `Office` and one `Person` (`scope=person&office_id=<uuid>&person_id=<uuid>`). Shows a single row for that active staff/head member. | Yes | Yes | Yes | Yes |
| **Report by Person** | **Office Head** | `Whole office` | Pinned server-side to the caller's assigned office (`scope=office&office_id=<own>`). Lists active `OFFICE_HEAD` and `OFFICE_STAFF` accounts of their office (plus the caller if missing from the active roster). Queries identical data to `Every staff member`. | Yes | Yes | Yes | Yes |
| **Report by Person** | **Office Head** | `Every staff member (one row each)` | Pinned to assigned office (`scope=all_staff&office_id=<own>`). Same own-office roster, one row per person (`Every staff member, <Office Name>`). | Yes | Yes | Yes | Yes |
| **Report by Person** | **Office Head** | `One person` | Pinned to assigned office; requires picking one `Person` from that office (`scope=person&office_id=<own>&person_id=<uuid>`). | Yes | Yes | Yes | Yes |
| **Report by Person** | **Office Staff** | **Unavailable in Generate modal** *(backend/saved view: `One person` — self only)* | `ReportsPage.js` omits `Report by Person` from Office Staff's Generate Report modal. However, backend (`GET /api/operations/reports/people` with `STAFF_VIEW_REPORTS` switch or `REPORTS_PER_PERSON` grant; `/api/logs/reports/personal` `kind='person'`) and `/reports` list **View** (`PeopleReportView`) support viewing, uploading (`DRAFT` -> `PUBLISHED`), printing, and exporting pre-existing own-account rows. | Conditional *(saved rows only)* | Conditional *(saved rows only)* | Conditional *(saved rows only)* | Conditional *(saved rows only)* |
| **Office Report** (`Office Accomplishment Report`) | **Super Admin** | `Whole Office` | Option `Whole Office` in the `Office` selector (`wholeOffice: true`, `office_id: null`, no `Service` field). Combines every service across **all offices** with qualifying activity. Can preview, save (`Saved`), print, and export; **cannot publish or create new versions**. | Yes | Yes | Yes | Yes |
| **Office Report** | **Super Admin** | `<Office Name>` | Named office in the `Office` selector (`office_id: <uuid>`, `service_id: null`, no `Service` field). Shows all services with qualifying activity in that office (`<Office Name> · Whole Service`). Can also open/print/export any `PUBLISHED`/`SUPERSEDED` single-service report created by an Office Head. | Yes | Yes | Yes | Yes |
| **Office Report** | **Super Admin** | Single-service generation | **Unavailable.** `Service` dropdown is hidden; `generateReport()` rejects `serviceId` with `400` for Super Admin. | No | No | No | No |
| **Office Report** | **Office Head** | `Whole Service` | `Office` is read-only as the assigned office; `Service` defaults to `Whole Service` (`service_id: null`). Shows all services in their office with qualifying activity. | Yes | Yes | Yes | Yes |
| **Office Report** | **Office Head** | `<Service Name>` | `Office` is read-only as the assigned office; `Service` selects one active service in that office (`service_id: <uuid>`). Shows only that service plus the total row. | Yes | Yes | Yes | Yes |
| **Office Report** | **Office Staff** | **Unavailable in UI list & generation** *(direct link: own office non-draft)* | Generation returns `403`. `ReportsPage.js` sets `personalOnly = true`, so Office Reports never appear in an Office Staff member's `/reports` table. Via direct `/reports/view?report=<id>`, non-draft (`PUBLISHED`/`SUPERSEDED`) own-office reports can be read/printed with `STAFF_VIEW_REPORTS` switch **or** `REPORTS_PER_PERSON`/`EXPORT_CSV` grant; **CSV/XLSX/DOCX** require `STAFF_VIEW_REPORTS` switch **or** `EXPORT_CSV` grant (`REPORTS_PER_PERSON` alone gets `403`). | Conditional *(direct URL + switch/grant)* | Conditional *(direct URL + switch or `EXPORT_CSV`)* | Conditional *(direct URL + switch or `EXPORT_CSV`)* | Conditional *(direct URL + switch or `EXPORT_CSV`)* |
| **Transaction Report** | **Office Staff** | Read-only `<Office Name>` *(self only)* | No scope picker; server pins `my-log` and `personal_reports` (`kind='transaction'`) to the signed-in staff member and their assigned office. | Yes | Yes | Yes | Yes |
| **Transaction Report** | **Super Admin** | **Own log unavailable** / *Published staff submissions (all offices)* | `GET /api/operations/reports/my-log` returns `403` for Super Admin. Can view, print, and download `PUBLISHED` staff Transaction Reports across all offices from `/reports` (`DRAFT` rows return `404`). | Yes *(staff `PUBLISHED` only)* | Yes *(staff `PUBLISHED` only)* | Yes *(staff `PUBLISHED` only)* | Yes *(staff `PUBLISHED` only)* |
| **Transaction Report** | **Office Head** | **Hidden in modal** *(own log API & direct URL supported)* / *Published staff submissions (own office)* | Modal omits `Transaction Report` for Office Head, though `GET /api/operations/reports/my-log` and `/reports/view?kind=transaction&from=...&to=...` work for their own log. In `/reports`, Office Head can view, print, and download `PUBLISHED` staff Transaction Reports from their assigned office. | Yes *(staff `PUBLISHED` or direct URL own log)* | Yes *(staff `PUBLISHED` or direct URL own log)* | Yes *(staff `PUBLISHED` or direct URL own log)* | Yes *(staff `PUBLISHED` or direct URL own log)* |
| **Service Detail Report** | **Super Admin** | `<Office Name>` + `<Service Name>` *(hidden in UI)* | **Unreachable from `/reports` modal** (`ReportsPage.js` omits `'service_detail'` from `reportTypeOptions`). Backend `GET /api/logs/reports/service-detail` and `ServiceDetailSheet.js` are implemented for any office and active service. | Yes *(if rendered)* | Yes *(if rendered)* | **No** *(not implemented)* | **No** *(not implemented)* |
| **Service Detail Report** | **Office Head** | Own `<Office Name>` + `<Service Name>` *(hidden in UI)* | **Unreachable from `/reports` modal.** Backend permits own office and one service in that office. | Yes *(if rendered)* | Yes *(if rendered)* | **No** *(not implemented)* | **No** *(not implemented)* |
| **Service Detail Report** | **Office Staff** | **Unavailable** | Server returns `403`. | No | No | No | No |

> **Note on Executive role:** `Executive` cannot generate reports (`403` on `POST /api/logs/reports`, `GET /api/operations/reports/people`, `GET /api/operations/reports/my-log`, `GET /api/logs/reports/service-detail`), cannot view staff Transaction Reports, and can only read/print/export (`CSV`, `XLSX`, `DOCX`) `PUBLISHED` and `SUPERSEDED` **Office Reports** across all offices with generator/publisher names stripped.

---

## 3. Report by Person (`Staff Accomplishment Report`)

### 3.1 Which Staff Appear, Attribution, and Sort Order

- **Staff roster inclusion**: `operations-service` (`readPeopleReport()` in `apps/operations-service/src/modules/reports/people.js`) calls `identity-service` `GET /api/internal/office-accounts` (`apps/identity-service/src/app/api/internal/office-accounts/route.js`), returning all `accounts` where `is_active = true` and `role_key IN ('OFFICE_HEAD', 'OFFICE_STAFF')` for the requested `office_id` (or `all_offices=true` for Super Admin's `Whole office` scope).
  - If an `OFFICE_HEAD` caller is absent from the returned roster map, their own `(user.id, user.fullName)` is inserted into the map (`people.js` line 151).
  - Display names are refreshed against current `identity-service` names via `withCurrentAccountNames()` (`apps/operations-service/src/modules/transaction/current-names.js`).
  - **Zero-activity accounts**: For `office` and `all_staff` scopes, every active roster member with 0 transactions in the period still receives a row. For `person` scope, the chosen person still receives a row even with 0 transactions.
  - **Excluded accounts**: Inactive accounts (`is_active = false`), accounts reassigned to a different office, and `SUPER_ADMIN` accounts who started transactions are filtered out of per-person rows (`names.has(lower(r.person_id))`) in `office` and `all_staff` scopes, even though SQL `GROUPING SETS` computes `totals` across `eligible`. (For `OFFICE_HEAD`, non-roster handlers are bucketed into `person_key = NULL` in SQL and excluded from `items`.)
- **Transaction attribution (`PEOPLE_REPORT_SQL`)**: Every figure is attributed to **`t.started_by`** (the user who started the transaction), regardless of who later completed or held it:
  - `Handled`, `On time`, `Late`, `Typical processing time` (`percentile_cont(0.5)` of `elapsed_working_minutes` across `COMPLETED` rows), `Paused time` (`COALESCE(sum(held_minutes), 0)`), `Closed automatically` (`AUTO_CLOSED`), `Cancelled` (`CANCELLED`), `Open now` (`IN_PROGRESS` / `ON_HOLD`), and `Rating (answers)` (`service_ratings.stars` joined on `transaction_id`) all belong to `t.started_by`.
  - `Complaints`: `fetchComplaintCounts()` queries `oversight-service` `/api/internal/complaint-links` for complaint counts keyed by uppercase `tracking_no`, then `PEOPLE_COMPLAINT_SQL` sums those counts onto the `t.started_by` of matching non-seeded transactions started in the period.
- **Default sort order**: Sorted alphabetically ascending by `person_name` using JS `String.prototype.localeCompare()`, tie-broken by `person_id` ascending.

### 3.2 Column Definitions (Identical Across All Four Formats)

**Print / Save as PDF**, **CSV**, **Excel (`.xlsx`)**, and **Word (`.docx`)** all use the exact same **11 columns** in left-to-right order (defined by `PEOPLE_HEADINGS` in `apps/frontend/src/lib/ui/people-report.js` and `personExport()` in `apps/frontend/src/lib/ui/report-download.js`):

| Pos | Column Label | Alignment (Print) | What One Cell Represents |
| --- | --- | --- | --- |
| 1 | `Person` | Left | Staff member's display name (`person_name`), or `Name not available` if null/empty. |
| 2 | `Handled` | Right | Total non-seeded transactions started by the person in the date range (all statuses). |
| 3 | `Finished on time` | Right | `<on_time> (<on_time_percent>%)` for `COMPLETED` rows with `is_compliant = true` out of `measured_completed` (`is_compliant IS NOT NULL`). |
| 4 | `Finished late` | Right | Count of `COMPLETED` transactions with `is_compliant = false`. |
| 5 | `Typical processing time` | Right | Median (`percentile_cont(0.5)`) `elapsed_working_minutes` of `COMPLETED` transactions with non-null elapsed working minutes, formatted as `minutesText()`. |
| 6 | `Paused time` | Right | Sum of `held_minutes` across the person's handled transactions, formatted as `minutesText()`. |
| 7 | `Closed automatically` | Right | Count of `AUTO_CLOSED` transactions. |
| 8 | `Cancelled` | Right | Count of `CANCELLED` transactions. |
| 9 | `Open now` | Right | Count of transactions started in the period whose current status is `IN_PROGRESS` or `ON_HOLD`. |
| 10 | `Rating (answers)` | Right | `<average.toFixed(1)> (<rating_count>)` across citizen ratings (`1`–`5` stars) linked to the person's handled transactions. |
| 11 | `Complaints` | Right | Total complaints citing the tracking number of a transaction the person started in the period. |

> **Note:** Legacy helpers `peopleCsv()` and `reportCsvName()` in `apps/frontend/src/lib/ui/people-report.js` (which appended `From` and `To` columns and used `'?'` placeholders) are **unused** by the current UI; all downloads route through `DownloadReportMenu` and `personExport()` in `report-download.js`.

#### Surrounding Header, Notes, and Filename Layout by Format

- **Print / Save as PDF (`PeopleReportSheet.js`)**:
  - Title: `Staff Accomplishment Report`; Scope line: `All offices`, `Every staff member, <Office Name>`, `<Office Name>`, or `<Person Name>, <Office Name>`.
  - Metadata: `Period`, `Generated` (`MM/DD/YYYY h:mm AM/PM` Manila), `Generated by`, optional `Uploaded` (when `publishedAt` is present), optional amber warning `Draft: upload this report when it is ready.` (when `status === 'DRAFT'`).
  - Notes below table: `SEED_NOTE` (with ` (<N> left out.)` appended when `excluded_seed_count > 0`), `report.basis`, and `complaintsNote(report)`.
  - Signature block (`SignatureLines`): `Prepared by` (`Super Admin` when `office_id === null`, `Office Head` otherwise) and blank `Noted by`.
- **CSV / Excel / Word (`personExport` -> `exportLines` in `report-download.js`)**:
  - Filename: `Staff_Accomplishment_Report.{csv,xlsx,docx}` (or `Staff_Accomplishment_Report_Draft.{csv,xlsx,docx}` when `status === 'DRAFT'`).
  - Preceding rows/paragraphs: `Staff Accomplishment Report`, scope line, `Period: ...`, `Generated: ...`, `Generated by: ...`, optional `Draft` (then a blank row in CSV/XLSX before the 11-column table).
  - Trailing rows/paragraphs: (blank row in CSV/XLSX), `SEED_NOTE` (never appends `excluded_seed_count`), `report.basis`, `complaintsNote(report)`. No signature block.
  - CSV encoding: UTF-8 BOM (`\uFEFF`), CRLF (`\r\n`), apostrophe prefix (`'`) on values matching `/^[\s\uFEFF]*[=+@\-\t\r]/` except exact `'-'`.
  - XLSX styling: Sheet name `Report`; every cell stored as `type: String`; all columns fixed at `width: 24`; no worksheet orientation set.
  - DOCX layout: `PageOrientation.LANDSCAPE`, `WidthType.PERCENTAGE` (`100%`), plain unstyled `Table` and `Paragraph` elements.

### 3.3 Totals Row, Zero Values, Missing Values, and Empty Results

- **Totals row**: **None** is rendered in any format (`report.totals` is used only to decide `complaintsNote`).
- **Zero handled (`handled === 0 && handled != null`)**: `peopleDisplayRows()` replaces **all 10 metric cells** (`Handled` through `Complaints`) with a single hyphen **`-`**.
- **Non-zero handled (`handled > 0`)**:
  - Count columns (`Handled`, `Finished late`, `Closed automatically`, `Cancelled`, `Open now`): `en-PH` formatted integer (`0`, `14`, `1,250`).
  - `Finished on time`: **`-`** when `on_time_percent == null` (i.e. `measured_completed === 0`), otherwise `<count> (<pct>%)` with up to 1 decimal place (`0 (0%)`, `9 (75%)`, `7 (77.8%)`).
  - `Typical processing time`: **`-`** when `median_working_minutes == null`, otherwise `minutesText()` (`0 min`, `45 min`, `1 h 15 min`).
  - `Paused time`: **`0 min`** when `0`, `<h> h <m> min` / `<m> min` when `> 0`, or **`-`** if `null`.
  - `Rating (answers)`: **`-`** when `rating_average == null` (`rating_count === 0`), otherwise `<avg.toFixed(1)> (<count>)` (e.g., `4.5 (4)`).
  - `Complaints`: **`-`** when `linked_complaints == null` (Oversight complaint lookup failed/unconfigured), otherwise `en-PH` integer (`0`, `2`).
- **Empty results (`items: []`)**: Renders the 11-column header row with 0 body rows.

#### Sample Output (Report by Person)

| Person | Handled | Finished on time | Finished late | Typical processing time | Paused time | Closed automatically | Cancelled | Open now | Rating (answers) | Complaints |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ana Cruz | - | - | - | - | - | - | - | - | - | - |
| Juan Dela Cruz | 12 | 9 (75%) | 2 | 45 min | 15 min | 0 | 1 | 0 | 4.8 (6) | 0 |
| Maria Santos | 4 | 0 (0%) | 1 | 1 h 10 min | 0 min | 1 | 0 | 2 | - | 1 |

### 3.4 Date Range, Timezone, Inclusion Rules, and Preview vs Export

- **Date range**: Two `YYYY-MM-DD` inputs (`From` and `To`), defaulting to the 1st of the current Asia/Manila month through `todayManila()` (inclusive; `From <= To`).
- **Timezone & inclusion**: Fixed `Asia/Manila` (`UTC+08:00`): `[fromT00:00:00+08:00, (to + 1 day)T00:00:00+08:00)`. Includes transactions in `transactions` table whose `started_at` falls in that window, excluding seeded demo data (`EXISTS (SELECT 1 FROM seeded_transactions ...)` or `tracking_no ~ '-9[0-9]{3}$'` with last 4 digits `<> '9000'`).
- **Preview vs Export**: Client-side CSV/XLSX/DOCX exports serialize the exact in-memory `report` payload rendered on `/reports/view`.

### 3.5 Source Paths (Report by Person)

- UI form & sheet: `apps/frontend/src/components/reports/PeopleReport.js`, `apps/frontend/src/components/reports/PeopleReportSheet.js`, `apps/frontend/src/components/reports/ReportView.js`, `apps/frontend/src/components/reports/DownloadReportMenu.js`, `apps/frontend/src/components/reports/SignatureLines.js`
- Formatting & export helpers: `apps/frontend/src/lib/ui/people-report.js`, `apps/frontend/src/lib/ui/report-download.js`, `apps/frontend/src/lib/ui/date-format.js`, `apps/frontend/src/lib/ui/insights.js`, `apps/frontend/src/lib/api/reports.js`
- Operations API & SQL: `apps/operations-service/src/app/api/reports/people/route.js`, `apps/operations-service/src/modules/reports/people.js`, `apps/operations-service/src/modules/transaction/current-names.js`
- Identity roster & personal storage: `apps/identity-service/src/app/api/internal/office-accounts/route.js`, `apps/oversight-service/src/modules/reports/personal-reports.js`, `apps/oversight-service/src/app/api/reports/personal/route.js`

---

## 4. Office Report (`Office Accomplishment Report`)

### 4.1 Service Grouping and Zero-Record Rules

- **How services are grouped**: `buildFigures()` (`apps/oversight-service/src/modules/reports/reports.js`) runs `loadKpis(..., { groupBy: 'total' })` and `loadKpis(..., { groupBy: 'service' })` (`apps/oversight-service/src/modules/analytics/kpi.js`) against `analytics_transactions`, grouping rows by `service_id`.
- **Name resolution**: Service and office names are loaded from `core-service` (`loadNames()` in `apps/oversight-service/src/modules/reports/names.js`, passing `status=all` for `SUPER_ADMIN` so inactive services resolve) with historical fallback to `operations-service` (`POST /api/internal/report-names`). Missing names fall back to `Unknown service (<id>)` / `Unknown office (<id>)` on generation, or `Service (name not available)` / `Office name unavailable (historical record)` at display/export time.
- **Offices and services with no records**:
  - `computeKpis()` only creates group buckets for `service_id` values present in qualifying `analytics_transactions` rows. Services (and in `Whole Office` reports, entire offices) with **zero qualifying transactions do not appear** in `figures.services`.
  - **Empty period (`Whole Office`)**: If `total.totals.received === 0 && total.totals.outcomes.completed === 0`, the server throws `400 NO_TRANSACTIONS` (`"No transactions found for the selected period."`), even if older `IN_PROGRESS` or `ON_HOLD` rows exist.
  - **Empty period (named office / single service)**: Generation succeeds with `figures.services = []`, rendering **only** the `Total (all services)` row.

### 4.2 Column Schemas & Left-to-Right Order

Office Report exports use **two different column schemas**: an **11-column summary schema** for **Print / Save as PDF** and **Word (`.docx`)**, and a **23-column detailed schema** for **CSV (`.csv`)** and **Excel (`.xlsx`)**.

#### Schema A — Print / Save as PDF (`ReportDetail.js`) & Word `.docx` (`docx.js`): 11 Columns

| Pos | Column Label | Alignment | Print / PDF (`FiguresTable` in `ReportDetail.js`) | Word `.docx` (`docx.js` + `report-text.js`) |
| --- | --- | --- | --- | --- |
| 1 | `Service` | Left | Service name; if `office_id === null` (`Whole Office`), formatted as `<Office Name> — <Service Name>`. Total row: `Total (all services)`. | Service name **without** office prefix even when `office_id === null`. Total row: `Total (all services)`. |
| 2 | `Received` | Right | `received` (`en-PH` integer or `-`). | Same (`en-PH` integer or `-`). |
| 3 | `On time` | Right | `results.on_time` (`en-PH` integer or `-`). | Same. |
| 4 | `Late` | Right | `results.late_total` (`late + late_auto_closed`; `en-PH` integer or `-`). | Same. |
| 5 | `Late (auto-closed)` | Right | `results.late_auto_closed` (`en-PH` integer or `-`). | Same. |
| 6 | `On-time rate` | Right | `No rate yet` if null/undefined, else `<on_time_rate>%` (e.g., `85.7%`). | Same. |
| 7 | `Cancelled` | Right | `cancelled` (`en-PH` integer or `-`). | Same. |
| 8 | `Auto-closed (unclaimed)` | Right | `auto_closed` (`en-PH` integer or `-`). | Same. |
| 9 | `Open now` | Right | `pending.count` (`en-PH` integer or `-`). | Same. |
| 10 | `Not in student registry` | Right | `not_in_registry` (`en-PH` integer or `-`). | Same. |
| 11 | `Queue wait` | Right | `<avg> min average (<n> measured)`, `Not measured`, or `-`. | Same. |

- **Print / PDF secondary table (`RatingsSection.js`, not present in CSV/XLSX/DOCX)**:
  - Rendered below the figures table under heading `Service ratings` with **3 columns**:
    1. `Service` (Left) · 2. `Ratings` (Right) · 3. `Average` (Right, `<avg.toFixed(2)> / 5` or `–`)
  - Sorted by `max(service_name), service_id`; ends with summary row `All services` (`total_count`, count-weighted `average`). If `items.length === 0`, renders `No Ratings for This Period`.
- **Word `.docx` structure (`docx.js`)**:
  - Filename: `CCCMS_Report_<Office>_<MMDDYYYY>.docx` (uses `Office` when `office_name` is null).
  - Header block: PUP seal (`PUP_LOGO_PNG`), `POLYTECHNIC UNIVERSITY OF THE PHILIPPINES, QUEZON CITY`, `Office Accomplishment Report`, `<Office Name>` (or `Office name unavailable (historical record)`), `Period`, `Generated`, `Version`, optional `Published`, optional Draft line, optional `Reason for this version`, 11-column table (`MAROON` `#800000` header, `MAROON_TINT` `#FBF2F2` total row), `REPORT_NOTES` + `figures.basis`, and `Prepared by` (`Office Head`) / `Noted by` (`""`).

##### Sample Output (Schema A — Print / PDF & Word `.docx`)

| Service | Received | On time | Late | Late (auto-closed) | On-time rate | Cancelled | Auto-closed (unclaimed) | Open now | Not in student registry | Queue wait |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Certification of Grades | 0 | 0 | 0 | 0 | No rate yet | 0 | 0 | 0 | 0 | Not measured |
| Issuance of Official Transcript of Records | 15 | 10 | 2 | 1 | 83.3% | 1 | 1 | 2 | 0 | 8.5 min average (12 measured) |
| **Total (all services)** | **15** | **10** | **2** | **1** | **83.3%** | **1** | **1** | **2** | **0** | **8.5 min average (12 measured)** |

#### Schema B — CSV (`csv.js`) & Excel `.xlsx` (`xlsx.js`): 23 Columns

Both CSV and Excel export the exact `reportTable(report)` structure from `apps/oversight-service/src/modules/reports/csv.js`:

| Pos | Exact Column Label | CSV Value | Excel `.xlsx` Type / Format |
| --- | --- | --- | --- |
| 1 | `Office` | `report.office_name`, or `Office name unavailable (historical record)` | `String` |
| 2 | `Period` | `Weekly`, `Monthly`, `Half-year`, `Annual`, `Custom`, or `Period not recorded` | `String` |
| 3 | `From` | `MM/DD/YYYY` (via `usDate(report.from)`) | `String` |
| 4 | `To` | `MM/DD/YYYY` (via `usDate(report.to)`) | `String` |
| 5 | `Version` | Integer (`1`, `2`, ...) or empty (`""`) for `PREVIEW` | `Number` (right-aligned), or `null` |
| 6 | `Status` | `Draft`, `Published`, `Superseded`, or `Status not recorded` | `String` |
| 7 | `Service` | Service name (no office prefix) or `Service name unavailable (historical record)`; total row: `Total (all services)` | `String` |
| 8 | `Received` | Integer (`0`, `15`, ...) | `Number` (right-aligned) |
| 9 | `On time` | Integer (`0`, `10`, ...) | `Number` (right-aligned) |
| 10 | `Late (including closed automatically)` | Integer (`results.late_total`) | `Number` (right-aligned) |
| 11 | `Closed automatically` | Integer (`results.late_auto_closed`) | `Number` (right-aligned) |
| 12 | `% finished on time` | Plain numeric decimal (`83.3`, no `%` sign) or `""` when null | `Number` with Excel format `0.0"%"` (right-aligned), or `null` |
| 13 | `Cancelled` | Integer (`cancelled`) | `Number` (right-aligned) |
| 14 | `Auto-closed (unclaimed)` | Integer (`auto_closed`) | `Number` (right-aligned) |
| 15 | `Pending now` | Integer (`pending.count`) | `Number` (right-aligned) |
| 16 | `Not in registry` | Integer (`not_in_registry`) | `Number` (right-aligned) |
| 17 | `Past transactions recorded` | Integer (`backdated`) | `Number` (right-aligned) |
| 18 | `Started outside hours` | Integer (`started_outside_hours`) | `Number` (right-aligned) |
| 19 | `Average processing time (working minutes)` | Number (`time.average_minutes`) or `""` when null | `Number` (right-aligned), or `null` |
| 20 | `Typical processing time (working minutes)` | Number (`time.median_minutes`) or `""` when null | `Number` (right-aligned), or `null` |
| 21 | `Processing time for 90% of transactions (working minutes)` | Number (`time.p90_minutes`) or `""` when null | `Number` (right-aligned), or `null` |
| 22 | `Queue waits measured` | Integer (`queue_wait.measured`) or `""` if pre-CC040 | `Number` (right-aligned), or `null` |
| 23 | `Average queue wait (minutes)` | Number (`queue_wait.average_minutes`) or `""` if unmeasured | `Number` (right-aligned), or `null` |

- **CSV formatting**: Filename `CCCMS_Report_<Office>_<MMDDYYYY>.csv`, UTF-8 BOM (`\uFEFF`), CRLF (`\r\n`), header on row 1 (no title/metadata banner rows above it), formula-injection `'` prefix on string values matching `/^[=+\-@\t\r]/` or `/^[\s\uFEFF]+[=+\-@]/`.
- **Excel `.xlsx` formatting**: Filename `CCCMS_Report_<Office>_<MMDDYYYY>.xlsx`, sheet `Report`, `orientation: 'landscape'`, rows 1–8 contain university header, report title, office name, `Period`, `Version`, `Generated`, optional `Published`, and optional Draft notice; row 9 is blank; row 10 is the maroon (`#800000`) wrapped header row; the final `Total (all services)` row uses bold text on `#FBF2F2`.

##### Sample Output (Schema B — CSV & Excel `.xlsx`, Columns 1–12 and 13–23)

*Columns 1–12:*

| Office | Period | From | To | Version | Status | Service | Received | On time | Late (including closed automatically) | Closed automatically | % finished on time |
| --- | --- | --- | --- | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Office of the University Registrar | Monthly | 10/01/2026 | 10/31/2026 | 1 | Published | Issuance of Official Transcript of Records | 15 | 10 | 2 | 1 | 83.3 |
| Office of the University Registrar | Monthly | 10/01/2026 | 10/31/2026 | 1 | Published | Total (all services) | 15 | 10 | 2 | 1 | 83.3 |

*Columns 13–23 (same rows continued):*

| Cancelled | Auto-closed (unclaimed) | Pending now | Not in registry | Past transactions recorded | Started outside hours | Average processing time (working minutes) | Typical processing time (working minutes) | Processing time for 90% of transactions (working minutes) | Queue waits measured | Average queue wait (minutes) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 2 | 0 | 1 | 0 | 64.5 | 55 | 120 | 12 | 8.5 |
| 1 | 1 | 2 | 0 | 1 | 0 | 64.5 | 55 | 120 | 12 | 8.5 |

### 4.3 Row Representation, Sort Order, Totals, and Value Rules

- **One row**: One `service_id` with qualifying activity in the selected scope/period, plus a mandatory final `Total (all services)` row (`figures.total`).
- **Default sort order**: Alphabetical ascending by `service_name` (`localeCompare`), tie-broken by `service_id` ascending (`reports.js` line 111), followed by `Total (all services)`.
- **Zero / missing / empty**:
  - Numeric zero counts display as `0` in all formats.
  - Missing `on_time_rate` (`on_time + late_total === 0`) displays as `No rate yet` in Print/Word, `""` in CSV, and a blank cell (`null`) in Excel.
  - Missing timing metrics (`average_minutes`, `median_minutes`, `p90_minutes`) are omitted from Print/Word and appear as `""` in CSV / blank cells in Excel.
  - Missing `queue_wait` object displays `-` in Print/Word and `""`/blank in CSV/Excel; `queue_wait.measured === 0` displays `Not measured` in Print/Word and `0` (`Queue waits measured`) + `""`/blank (`Average queue wait`) in CSV/Excel.

### 4.4 Date Range, Timezone, Inclusion Rules, and Preview vs Export

- **Period choices**: `Weekly` (Monday–Sunday), `Monthly` (full calendar month including leap-day Feb 29), `Half-year` (`Jan 1–Jun 30` or `Jul 1–Dec 31`), `Annual` (`Jan 1–Dec 31`), `Custom dates` (`from <= to`), and `Academic term` (resolved via Calendar terms into `period_type = 'custom'` + `figures.period_label`).
- **Timezone & inclusion (`kpi.js`)**: Fixed `Asia/Manila` (`[from 00:00:00, (to + 1 day) 00:00:00)`):
  - **By Manila `started_at` in period**: `Received`, `Cancelled`, `Auto-closed (unclaimed)`, `Late (auto-closed)` (`AUTO_CLOSED` where `is_compliant !== true`), `Not in student registry` (`registry_status IN ('NOT_FOUND', 'EXPIRED')`), `Past transactions recorded` (`is_backdated = true`), `Started outside hours` (`!is_backdated && started_outside_hours = true`), and `Queue waits` (`queue_wait_minutes >= 0`).
  - **By Manila `ended_at` in period (`status = 'COMPLETED'`, `outcome IS NULL OR outcome IN ('GRANTED', 'DISAPPROVED')`)**: `On time` (`is_compliant = true`), `Late` (`is_compliant = false`), and processing-time metrics (`elapsed_working_minutes` where `is_compliant IS NOT NULL`).
  - **Period-independent**: `Open now` / `Pending now` counts all rows currently in `IN_PROGRESS` or `ON_HOLD` regardless of `started_at`.
  - **Seeded records**: `analytics_transactions` retains unpurged `is_seeded` historical records unless purged via `purge_seeded_analytics`.
- **Preview vs Saved vs Published**:
  - `Generate Report` creates an in-memory `PREVIEW` (`status: 'PREVIEW'`, `version: null`, signed `preview_token`). Exporting from preview hits `POST /api/logs/reports/preview-export`, which formats the exact preview payload without saving to `reports`.
  - Clicking **Save** persists a `DRAFT` row (`figures.saved_flow = true`, exposed as `SAVED` in the DTO) and re-points the URL to `/reports/view?report=<id>`, where saved exports hit `GET /api/logs/reports/:id/export.{csv,xlsx,docx}`.
  - `PUBLISHED` reports freeze their `figures` snapshot permanently.

### 4.5 Source Paths (Office Report)

- UI & helpers: `apps/frontend/src/components/reports/ReportsPage.js`, `apps/frontend/src/components/reports/ReportView.js`, `apps/frontend/src/components/reports/ReportDetail.js`, `apps/frontend/src/components/reports/DownloadReportMenu.js`, `apps/frontend/src/components/ratings/RatingsSection.js`, `apps/frontend/src/components/reports/SignatureLines.js`, `apps/frontend/src/lib/ui/reports.js`, `apps/frontend/src/lib/api/reports.js`
- Oversight API & exporters: `apps/oversight-service/src/app/api/reports/route.js`, `apps/oversight-service/src/app/api/reports/preview-export/route.js`, `apps/oversight-service/src/app/api/reports/[id]/route.js`, `apps/oversight-service/src/app/api/reports/[id]/export.{csv,xlsx,docx}/route.js`, `apps/oversight-service/src/modules/reports/{reports,csv,xlsx,docx,report-text,export-access,names,current-names}.js`, `apps/oversight-service/src/modules/analytics/{kpi,period}.js`, `apps/oversight-service/src/lib/switches.js`

---

## 5. Office Staff Transaction Report (`Transaction Report`)

### 5.1 Column Definitions (Identical Across All Four Formats)

**Print / Save as PDF** (`MyLogSheet.js`), **CSV**, **Excel (`.xlsx`)**, and **Word (`.docx`)** (`transactionExport()` in `apps/frontend/src/lib/ui/report-download.js`) all share the exact same **6 columns** in left-to-right order:

| Pos | Column Label | Alignment (Print) | What One Cell Represents |
| --- | --- | --- | --- |
| 1 | `Transaction number` | Left | Transaction `tracking_no` (no client name, email, or student number is ever fetched or displayed). |
| 2 | `Service` | Left | `service_name` recorded on the transaction. |
| 3 | `Started` | Left | Manila start timestamp (`MM/DD/YYYY h:mm AM/PM` via `formatManilaStamp(started_manila)`). |
| 4 | `Ended` | Left | Manila end timestamp (`MM/DD/YYYY h:mm AM/PM`), or empty string `""` if `ended_at` is null. |
| 5 | `Working time` | Right | Elapsed working minutes (`minutesText()` when `working_minutes != null`), or `—` when null. |
| 6 | `Result` | Left | `Early`, `On time`, `Late`, or `—`. |

#### Summary Metrics, Notes, and Signatures Around the Table

- **7 summary figures (shown above the table in Print/PDF and as metadata facts in CSV/XLSX/DOCX)**:
  `Transactions`, `Completed`, `On time` (derived from `resultCounts.on_time`), `Early` (`resultCounts.early`), `Late` (`resultCounts.late`), `Cancelled`, `Still open`.
  *(Note: `myLogResultCounts()` recounts `EARLY`, `ON_TIME`, and `LATE` across `COMPLETED` rows in `report.transactions` so older saved snapshots stay consistent with the `Result` column.)*
- **Footers**:
  - All 4 formats include `report.basis`.
  - **Print / PDF**: `<SignatureLines>` displays `Prepared by` with `<Full Name>, <Role Label>` (`Office Staff` or `Office Head`, or role label alone if `name` is null) and displays `Noted by` **only** when server env `REPORT_NOTED_BY_ENABLED === 'true'` (title from `REPORT_NOTED_BY_TITLE`, off by default).
  - **CSV / XLSX / DOCX**: Include `myLogPreparedByText(report)` in trailing `notes` (no `Noted by` line).

### 5.2 Row Representation, Sort Order, Totals, Zeros, Missing, and Empty Results

- **One row**: One non-seeded transaction in the caller's office where `started_by = caller` **or** `ended_by = caller` (max `5,000` rows; `MAX_ROWS = 5000`).
- **Default sort order**: Chronological ascending by `COALESCE(t.ended_at, t.started_at), t.transaction_id`.
- **Totals row**: None inside the table (totals appear in the 7 summary fields above the table).
- **Zero / missing values**:
  - `Working time`: `0 min` when `working_minutes === 0`; `<m> min` or `<h> h <m> min` when `> 0`; **`—`** when `working_minutes == null` (`is_compliant` is null/undefined).
  - `Result`: `Early` (`status === 'COMPLETED' && is_compliant === true && variance_minutes < 0`), `On time` (`status === 'COMPLETED' && is_compliant === true && variance_minutes >= 0`), `Late` (`status === 'COMPLETED' && is_compliant === false`), or **`—`** (non-completed status or `PENDING`).
  - `Ended`: Blank (`""`) when `ended_manila` is null (e.g., `IN_PROGRESS`, `ON_HOLD`, `CANCELLED`, `AUTO_CLOSED`).
- **Empty results (`transactions: []`)**:
  - **Print / PDF**: Renders a single `colSpan={6}` body row reading `No transactions in this period.`.
  - **CSV / XLSX / DOCX**: Renders the 6-column header row followed by 0 data rows (with `Transactions: 0`, etc. in the summary block above).

#### Sample Output (Transaction Report)

| Transaction number | Service | Started | Ended | Working time | Result |
| --- | --- | --- | --- | ---: | --- |
| PUP-REG-20261015-0041 | Issuance of Official Transcript of Records | 10/15/2026 9:05 AM | 10/15/2026 9:05 AM | 0 min | Early |
| PUP-REG-20261015-0042 | Certification of Enrollment | 10/15/2026 10:00 AM | 10/15/2026 10:45 AM | 45 min | On time |
| PUP-REG-20261016-0008 | Authentication of Academic Documents | 10/16/2026 1:15 PM | 10/16/2026 4:30 PM | 3 h 15 min | Late |
| PUP-REG-20261017-0003 | Issuance of Honorable Dismissal | 10/17/2026 2:10 PM | | — | — |

### 5.3 Output Differences: Unsaved Preview vs Draft vs Published

| Aspect | Unsaved Preview (`status: null`) | Saved Draft (`status: 'DRAFT'`) | Published (`status: 'PUBLISHED'`) |
| --- | --- | --- | --- |
| **How reached** | Generate Report when no `DRAFT` exists for exact `(from, to)` (`/reports/view?kind=transaction&from=...&to=...`). | Clicking **Save as draft** (`POST /api/logs/reports/personal`), or regenerating an existing `(person, 'transaction', from, to)` draft (`/reports/view?personal=<id>`). | Clicking **Publish** (requires open `[opens_at, closes_at)` in `submission_windows`; freezes snapshot). |
| **On-screen / Print notice** | None. | Displays `Draft: this report has not been published.` above the table. | Notice removed. |
| **CSV / XLSX / DOCX `facts`** | Does **not** include `'Draft'`. | Includes `'Draft'` row/paragraph after `Generated: ...`. | Does **not** include `'Draft'`. |
| **Download filename** | `Transaction_Report.{csv,xlsx,docx}` | `Transaction_Report_Draft.{csv,xlsx,docx}` | `Transaction_Report.{csv,xlsx,docx}` |
| **Toolbar actions** | `Cancel`, `Save as draft`, `Publish`, `Download report` menu. | `Cancel`, `Save as draft` (refreshes snapshot), `Publish`, `Download report` menu. | `Cancel`, `Download report` menu (`Save as draft` & `Publish` hidden). |
| **Visibility to other roles** | Ephemeral; caller only. | Private to owning Office Staff member (`404` to Super Admin / Office Head). | Listed in `/reports` and readable/printable/downloadable by **Super Admin** (all offices) and **Office Head** (own office). |

### 5.4 Date Range, Timezone, and Inclusion Rules

- **Period choices**: `Weekly`, `Monthly`, `Half-year` (default), `Annual`, `Custom dates`, `Academic term`. Maximum span enforced by both UI and backend: **`366` inclusive calendar days** (`MAX_DAYS = 366`).
- **Timezone & inclusion (`MY_LOG_SQL`)**: Fixed `Asia/Manila` (`[fromT00:00:00+08:00, (to + 1 day)T00:00:00+08:00)`). A non-seeded transaction in the caller's office is included if `started_by = caller OR ended_by = caller` AND **either** `started_at` **or** `ended_at` falls in the window. Excludes `seeded_transactions` and `-9xxx` (except `-9000`).

### 5.5 Source Paths (Transaction Report)

- UI & export helpers: `apps/frontend/src/components/reports/MyLogReport.js`, `apps/frontend/src/components/reports/MyLogSheet.js`, `apps/frontend/src/components/reports/ReportView.js`, `apps/frontend/src/components/reports/DownloadReportMenu.js`, `apps/frontend/src/components/reports/SignatureLines.js`, `apps/frontend/src/lib/ui/my-log.js`, `apps/frontend/src/lib/ui/report-download.js`
- Operations live source: `apps/operations-service/src/app/api/reports/my-log/route.js`, `apps/operations-service/src/modules/reports/my-log.js`
- Oversight drafts & publication: `apps/oversight-service/src/modules/reports/personal-reports.js`, `apps/oversight-service/src/modules/reports/submission-window.js`, `apps/oversight-service/src/app/api/reports/personal/**`

---

## 6. Other Report Tables: Service Detail Report *(Backend & View Implemented, Modal Entry Hidden)*

`Service Detail Report` (`apps/frontend/src/components/reports/ServiceDetailReport.js`, `ServiceDetailSheet.js`, and `apps/oversight-service/src/modules/reports/service-detail.js`) is implemented for **Super Admin** (any office + active service) and **Office Head** (own office + active service), **but is currently omitted from `reportTypeOptions` in `ReportsPage.js`**, so it cannot be launched from the `/reports` modal. When accessed/rendered, it supports **Print / Save as PDF** and **CSV (`.csv`)** (`CCCMS_ServiceDetail_<Service>_<MMDDYYYY>.csv`), with **no `.xlsx` or `.docx` export**.

It renders **two tables**:

### 6.1 Table 1: `Transactions`

- **Print / Save as PDF (`ServiceDetailSheet.js`, 5 columns)**:
  `1. Transaction number` (Left) · `2. Time in` (Left, `MM/DD/YYYY h:mm AM/PM` Manila) · `3. Time out` (Left) · `4. Working time` (Right, `<n> day(s)` if standard unit is `days`, else `minutesText()`, or `—`) · `5. Result` (Left: `Early`, `On time`, `Late`, or `Result not yet computed`)
  - Empty state: Single `colSpan={5}` row `No completed transactions in this period.`.
- **CSV (`serviceDetailToCsv()`, 7 columns)**:
  `1. Transaction number` · `2. Time in (Manila)` (`YYYY-MM-DD HH:MM`) · `3. Time out (Manila)` (`YYYY-MM-DD HH:MM`) · `4. Working minutes` (raw number or blank) · `5. Working days (services with a standard in days)` (1-decimal number or blank) · `6. Limit (working minutes)` (number or blank) · `7. Result`
  - Empty state: 0 data rows under the 7-column header.

##### Sample Output (`Transactions` — Print / Save as PDF)

| Transaction number | Time in | Time out | Working time | Result |
| --- | --- | --- | ---: | --- |
| PUP-REG-20261015-0041 | 10/15/2026 9:05 AM | 10/15/2026 9:05 AM | 0 min | Early |
| PUP-REG-20261015-0042 | 10/15/2026 10:00 AM | 10/15/2026 10:45 AM | 45 min | On time |

### 6.2 Table 2: `Monthly average`

- **Print / Save as PDF (`ServiceDetailSheet.js`, 6 columns)**:
  `1. Month` (Left, e.g., `October 2026`; final total row `All months`) · `2. Transactions` (Right) · `3. On time` (Right — includes `Early`) · `4. Early` (Right) · `5. Late` (Right) · `6. Average` (Right, `<n> day(s)` or `minutesText()`, or `—` when no measured rows)
- **CSV (`serviceDetailToCsv()`, 8 columns)**:
  `1. Month` (final row `All months`) · `2. Transactions` · `3. On time (of which early shown separately)` · `4. Of which finished early` · `5. Late` · `6. Average working minutes` · `7. Average (hours and minutes)` · `8. Average working days`
- **Inclusion & sorting**: Completed `analytics_transactions` rows (`status = 'COMPLETED'`, `outcome IS NULL OR outcome IN ('GRANTED', 'DISAPPROVED')`) whose Manila `ended_at` falls in the period (`This month`, `Last 3 months`, `Last 6 months` default, `This half-year`, or `Academic term`), sorted by `ended_at, transaction_id` (max `20,000` rows). Every calendar month from `from` to `to` appears in `Monthly average` (empty months show `0` counts and `—` / blank averages).
- **Print signature block**: `<SignatureLines />` defaults to `Prepared by: Office Head` and blank `Noted by`.

---

## 7. Print & Save as PDF Page Layout, Repeated Headers, and Pagination

All four report sheets share `.report-print-area` and `@media print` rules in `apps/frontend/src/app/globals.css` (lines 344–643) with `apps/frontend/src/components/print/PrintLetterhead.js`:

- **Page orientation & margins**:
  - `@page { size: landscape; margin: 0; }` sets **landscape** orientation across US Letter and A4 while setting `@page` margin to `0` so Chrome does not inject browser URL, date, title, or page-number text.
  - Visual page margins are provided by `.report-print-area` padding (`36mm` top, `34mm` bottom, `10mm` left, `10mm` right) with `-webkit-box-decoration-break: clone; box-decoration-break: clone;` so multi-page reports re-apply header/footer clearance on every printed page.
- **Repeating PUP Quezon City letterhead**:
  - `PrintHeader` (`position: fixed; top: 0`) and `PrintFooter` (`position: fixed; bottom: 0`) sit outside `.report-print-area` in `layout.js` and are activated on every printed page via `body:has(.report-print-area)`.
- **Repeated table headers & multi-page pagination**:
  - `.report-print-area thead { display: table-header-group; }` and `tfoot { display: table-footer-group; }` repeat the solid `#800000` maroon header row (`print-color-adjust: exact`) at the top of every new page when a long table spans pages.
  - `.table-shell` and `.overflow-x-auto` switch to `overflow: visible !important`, and `table` sets `min-width: 0 !important; width: 100%; break-inside: auto;` so tables break cleanly between pages without horizontal scrolling or clipping.
  - `tr { break-inside: avoid; }`, `h2, h3 { break-after: avoid; }`, `header, section { break-inside: avoid; }`, and `[data-testid="signature-lines"] { break-inside: avoid; }` prevent row splitting, orphaned headings, and split signature blocks.
- **Typography & fixed print column widths**:
  - Report content uses `Arial, Helvetica, sans-serif !important` at `11pt !important` (bold titles and headers).
  - **Office Report (`[data-testid="report-figures"]`)**: `table-layout: fixed`; column 1 (`Service`) is `20%`, and columns 2–11 share `8%` each.
  - **Report by Person (`[data-testid="people-sheet"]`)**: `table-layout: fixed`; column 1 (`Person`) is `18%`, and columns 2–11 share the remaining `82%`.
  - **Transaction Report (`.transaction-report-grid`)**: `table-layout: fixed`; cell borders `#333333` (`0.5pt`), column widths `16%` (`Transaction number`), `38%` (`Service`), `14%` (`Started`), `14%` (`Ended`), `9%` (`Working time`), `9%` (`Result`). (Other report tables use `0.5pt solid #94a3b8` borders.)

---

## 8. Verified Missing, Inconsistent, or Unreachable Behavior

1. **Office Report (`Whole Office`) metadata & `Prepared by` in server exports vs Print**:
   - When `office_id === null`, Print/PDF shows `Whole Office`, prefixes service rows as `<Office Name> — <Service Name>`, and renders `Prepared by: Super Admin`.
   - Server `csv.js`, `xlsx.js`, and `docx.js` treat null `office_name` as `"Office name unavailable (historical record)"` (filename `CCCMS_Report_Office_<MMDDYYYY>.*`), omit the office name prefix on `Service` rows in all three files, and `docx.js` hardcodes `Prepared by: Office Head`.
2. **Office Report (single-service scope) subtitle in server exports**:
   - Print/PDF shows `<Office Name> · <Service Name>`, while `xlsx.js` and `docx.js` display only `<Office Name>` and `csv.js` lacks a report-level service scope column (the `Service` column only shows the single service row and `Total (all services)`).
3. **Office Report `PREVIEW` and `SAVED` statuses in server exports**:
   - `STATUS_LABEL` in `csv.js` and `STATUS` in `report-text.js` only map `DRAFT`, `PUBLISHED`, and `SUPERSEDED`. Unsaved `PREVIEW` reports and `SAVED` reports (`saved_flow: true`) export as `"Status not recorded"` in CSV, Excel, and Word (and Print's `<article data-testid="report-sheet">` prints `(PREVIEW)` because `STATUS_LABEL` in `apps/frontend/src/lib/ui/reports.js` also lacks `PREVIEW`).
4. **Office Report `Publish` button absent in `ReportDetail.js`**:
   - Backend `POST /api/logs/reports/:id/publish` and `reportActions().publish` exist for `OFFICE_HEAD`, but `ReportDetail.js` currently renders only `Cancel` and `Save` for `PREVIEW`/`SAVED`/`DRAFT` states without a `Publish` button.
5. **Office Report `Service ratings` (`RatingsSection`) scope & format mismatch**:
   - `RatingsSection` renders only on screen and in Print/PDF (never in CSV, `.xlsx`, or `.docx`), and `ReportDetail.js` passes `from={report.period_from} to={report.period_to}` (which are `undefined` on the DTO, since the DTO exposes `from` and `to`) and no `serviceId`, so `getRatingSummary()` queries un-dated ratings for the office (or all offices when `office_id` is null).
6. **Report by Person — Office Staff UI generation disabled & unused CSV helper**:
   - Backend routes, `REPORTS_PER_PERSON` grant, and `PeopleReportView` support Office Staff's own `Report by Person`, but `ReportsPage.js` restricts Office Staff's modal to `Transaction Report` only. In `apps/frontend/src/lib/ui/people-report.js`, `peopleCsv()` and `reportCsvName()` remain unused legacy code superseded by `report-download.js`.
7. **Office Report — Office Staff `/reports` list vs direct access**:
   - Backend read/export rules allow `OFFICE_STAFF` to view/export own-office non-draft Office Reports with `STAFF_VIEW_REPORTS` switch or `REPORTS_PER_PERSON`/`EXPORT_CSV` grant, and `/reports/view?report=<id>` renders `ReportDetail`, but `ReportsPage.js` sets `personalOnly = true` for `OFFICE_STAFF` so Office Reports never appear in their `/reports` table.
8. **Service Detail Report & Office Head own Transaction Report omitted from `ReportsPage.js` modal**:
   - Both have working backend routes and `ReportView.js` views, and `Service Detail Report` has no `.xlsx`/`.docx` exporter, but `ReportsPage.js` omits `'service_detail'` and `'my_log'` from `reportTypeOptions`.
9. **Empty Transaction Report table body**:
   - Print/PDF displays a full-width `No transactions in this period.` row, whereas CSV, `.xlsx`, and `.docx` output only the 6-column header row with 0 body rows.
10. **Client-side `.xlsx` formatting vs server `.xlsx`**:
    - Client-side `exportBlob(..., 'xlsx')` (`report-download.js`, used by **Report by Person** and **Transaction Report**) writes all cells as `type: String` with fixed column `width: 24` and does not set worksheet page orientation, whereas server-side `reportToXlsx()` (`xlsx.js`, used by **Office Report**) sets `orientation: 'landscape'`, custom widths, styled maroon headers, and numeric `Number` types.
