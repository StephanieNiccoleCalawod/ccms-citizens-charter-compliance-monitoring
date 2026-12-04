# FE Dev tasking: UAT revisions

Date: December 3, 2026
From: FE Dev (Paula Michelle Villacarlos)
To: Project Manager
References: `UAT_REVISION_TASK_HANDOVER_12022026.md` (PM, December 2, 2026); `UAT_BE2_PROGRESS_12032026.md` (BE Dev 2, December 3, 2026)
Branch: `codebase-for-deployment`, read at commit `3edf620`

Front-end tasking and implementation status. Every item of the handover is listed once, either as finished and closed for the front end, implemented in the working tree and unit-tested, partially finished pending manual hosted measurements, or blocked. No commits have been created yet.

## 1. Board

| Task | P | Backend | Front end | Note |
|---|---|---|---|---|
| UAT-01 `me` answers 500 | P1 | **Finished** `c5b6cf2` | **Finished in FE code & unit-tested** | failure-safe `getCachedMe()`, deduplicated `/me`, visible banners on failure |
| UAT-02 Registry search finds nothing | P1 | BE Dev 1 | **Closed, no FE work** | only a screen check after the import |
| UAT-03 Reason outside working hours | P1 | **Finished** `8a75220` | **Finished in FE code & unit-tested** | `outsideHoursMessage()` + `StartTransactionForm` reason display in 12-hour times |
| UAT-04 Per-service performance and filter | P1 | **Finished** `b8958bb` | **Finished in FE code & unit-tested** | Service dropdown + `ServicePerformancePanel` on both `DashboardAnalytics` and `OfficeHeadDashboard` |
| UAT-05 Service detail report | P1 | **Finished** `f505831`, `f36ab85` | **Finished in FE code & unit-tested** | `ServiceDetailReport`, `ServiceDetailSheet`, print, CSV, standard header, and S8-46 notes |
| UAT-06 Own transaction log, Prepared by | P1 | **Finished** `0f393df` | **Finished in FE code & unit-tested** | `MyLogReport`, `MyLogSheet`, role/list gating, `SignatureLines` (`Noted by` hidden when off), `"Printed by"` removed |
| UAT-15 Hosted schema and deployment | P1 | BE Dev 1 | **Closed, no FE work** | smoke check of the four roles after deployment |
| UAT-07 PDF report header with the logo | P2 | - | **Blocked** | waiting for the PM's logo and sample header (not started) |
| UAT-08 Word and Excel export | P2 | **Finished** `8c63853`, `3edf620` | **Finished in FE code & unit-tested** | Download Excel & Download Word buttons in `ReportDetail`; hosted demo awaits BE Dev 1 deploying `3edf620` |
| UAT-09 Slow screens | P2 | open on both sides | **FE caching & priority finished; measurements pending** | `/me` deduplicated, `offices` & `services` cached, hidden tabs deferred; 5-load hosted DevTools `Finish` tables still pending manual browser run |
| UAT-10 Neon plan and restore | P2 | BE Dev 1 | **Closed, no FE work** | |
| UAT-11 Complaint after a low rating | P3 | - | **Closed** | future improvement, not to be started |
| UAT-12 Type of priority at the queue | P3 | - | **Closed** | cancelled by the PM |
| UAT-13 Steps across offices | P3 | - | **Closed** | known limitation, not to be built |
| UAT-14 Complaint categories vs ARTA | P3 | **Finished**, no change | **Closed, no FE work** | |

Six front-end tasks (UAT-01, 03, 04, 05, 06, 08) and the FE caching/prioritization work of UAT-09 are implemented in the working tree (`apps/frontend`) and unit-tested, ready for commit/deployment. UAT-09's 5-load before/after browser Network `Finish` measurements remain pending a live hosted browser run, and UAT-07 remains blocked waiting on the PM's logo and sample office header.

## 2. Open tasking

### T1 - UAT-03: say why a start is outside working hours (P1, half a day) — **Finished in FE code & unit-tested**

The service now sends the reason on its 409 answer: `details.reason` with a code (`NON_WORKING_DAY`, `HOLIDAY`, `SUSPENSION`, `LUNCH_BREAK`, `OUTSIDE_OFFICE_HOURS`), a description, and times as 24-hour `HH:MM`.

1. Add a text helper that turns each code into one plain sentence, using the existing display helpers in `src/lib/ui/date-format.js` (`formatTime`, `formatTimeRange`, `formatDateLong`) so the times read as 12-hour and the dates are written out.
2. `src/components/transactions/StartTransactionForm.js`, lines 401 to 404: keep the reason when the 409 is caught (today only the request body is kept, so the reason is thrown away).
3. The same file, lines 900 to 908: show the new sentence in the confirmation dialog. Keep today's fixed sentence as the fallback when no reason is sent.
4. Tests: one per code, plus an unknown code and a missing reason.

**Done when:** the dialog says the right sentence for a closed day, a holiday, a part-day suspension, a lunch break and ordinary after-hours, in 12-hour times.

### T2 - UAT-01: `/me` on the screens (P1, half a day) — **Finished in FE code & unit-tested**

1. `src/lib/api/account.js`, lines 11 to 17: keep successful answers in the cache only. Today a failed `/me` is cached for 60 seconds, so one 500 hides a person's access even after the service recovers.
2. Point `SessionGuard.js` (line 27), `AppShell.js` (line 175) and `ReportsPage.js` (line 53) at the shared cached call, so a page load asks `/me` once instead of four times. My account page keeps its own live call.
3. Show a short notice instead of silence when access cannot be read: `AppShell` and `ReportsPage` swallow the failure today, so a staff member just loses menu items with no explanation.
4. Tests: a failed `/me` is not served from the cache; one mount asks once.

**Done when:** no duplicate `/me` in the Network tab, and a failure says something on screen.

### T3 - UAT-04: Service filter and per-service performance (P1, two days) — **Finished in FE code & unit-tested**

The overview now accepts `service_id` and returns `service_performance[]`, `min_judged_for_service`, `scope.service_id` and `calculations.service_performance[]`.

1. `src/lib/api/insights.js`: send `service_id` on the overview call.
2. `src/components/dashboard/DashboardAnalytics.js`, lines 303 to 318: a **Service** dropdown beside Period and Office, "All services" by default, listing only the services of the chosen office, and part of what makes the figures reload.
3. A per-service table: service name, completed, on-time %, late %, early %, average time, and "Too few to judge" where there are too few judged transactions.
4. A "How is this calculated?" button on each new figure, fed from `calculations.service_performance` through the existing `CalculationInfo` component.
5. Service names come from the services list, because the answer carries only the id and the code. Never show a code.
6. Tests: the dropdown is scoped to the office, `service_id` reaches the request, the rates render, "too few" renders, and an Office Head sees only their own office.

**Done when:** the figures on screen equal the indicator API for one service and one period, and every figure has a working calculation note.

### T4 - UAT-05: service detail report (P1, two days) — **Finished in FE code & unit-tested**

`GET /api/logs/reports/service-detail` with `office_id`, `service_id` and `months=1|3|6` (or a period, term or school year), and the same address with `format=csv`.

1. Add a "Service detail" report type to the Generate Report dialog on the Reports page, for the Office Head (own office) and the Super Admin (any office): office, service, and the period as 1, 3 or 6 months or one of the existing period, term or school-year choices.
2. A report sheet: the header (office, service, period, date generated, and the service's own standard), the transaction table (transaction number, time in, time out, working time in that service's own unit, result), the monthly table, and the overall line.
3. Print and Save as PDF, a Download CSV button, and the calculation notes on both tables.
4. No client name, e-mail or student number: rows are identified by the transaction number only.
5. Tests: an empty month renders, a service with no transactions renders, the Office Head is limited to their own office.

**Done when:** a 6-month report matches the transaction list and the dashboard figures, and prints.

### T5 - UAT-06: own transaction log and Prepared by (P1, two days) — **Finished in FE code & unit-tested**

`GET /api/operations/reports/my-log?from=&to=`. The log is always the caller's own; the server refuses anything else.

1. `src/lib/auth/permissions.js`, lines 31 to 34, and `ReportsPage.js`, lines 38 to 67: let an Office Staff member reach their own log **without** the `STAFF_VIEW_REPORTS` switch, as a mode of its own, while the office reports stay out of their reach.
2. The Office Head keeps the office reports and gains their own log as another report type.
3. A log sheet with the period, the totals, the transaction table and the print layout.
4. `src/components/reports/SignatureLines.js`: "Prepared by" shows the signed-in person's name and role from `header.prepared_by` instead of today's fixed label, and "Noted by" follows `header.noted_by.enabled`, which is off by default (D3). The office report and report-by-person sheets keep their present behaviour.
5. Review "Printed by" on the printed sheet in `ReportDetail.js`, which BE Dev 2 asked about, so the person is named once and not twice.
6. Tests: a staff member sees only their own rows and never the office-report list; the Prepared-by name and role match the account; "Noted by" is absent while it is off.

**Done when:** the log prints with the signature block and shows no client names.

### T6 - UAT-08: Word and Excel buttons (P2, two hours) — **Finished in FE code & unit-tested (hosted demo pending deploy of `3edf620`)**

`GET /api/logs/reports/:id/export.xlsx` and `.../export.docx`. The routes, the libraries, the file layouts and the access rule are finished and belong to BE Dev 2; those files are not to be edited. The front end adds the buttons only.

1. `src/components/reports/ReportDetail.js`, lines 97 to 103: **Download Excel** and **Download Word** next to Download CSV, using the same token, the same download handling and the same refusal notice (the service uses the "Export reports to CSV" permission for all three formats, so no new permission key).
2. Tests: the three buttons are present, a 403 shows the access notice, and the file name comes from the service's own answer.

**Done when:** both files download from the screen with the same figures as the report.

**Note:** the live deployment is `58c4b01`, which does not contain the two routes, so this can be finished and tested locally but not demonstrated on the hosted system until BE Dev 1 confirms a newer deployment.

### T7 - UAT-09: page speed (P2, more than two days) — **FE caching & priority finished & unit-tested; manual browser timing tables pending**

1. Measure first: five loads of the Dashboard and the Office Home, "Finish" time, the PM's own method, for the **before** table, and send BE Dev 2 the list of the requests that finish last *(pending manual browser run on the hosted system)*.
2. Remove the duplicate `/me` calls (T2), cache the `offices` and `services` lists (`getCachedOffices`, `getCachedServices`, `clearCatalogueCache` in `src/lib/api/catalogue.js`) across Dashboard, Office Head Dashboard, Transactions, Add Transaction (`listSelectableServices`), and Reports (`ReportsPage`, `ServiceDetailReport`), and defer hidden-tab queries on `OfficeHeadDashboard` until above-the-fold overview resolves *(finished & unit-tested)*.
3. Measure again for the **after** table and send both to the PM, stating honestly if the 3-second target is not reached *(pending manual browser run on the hosted system)*.

**Order:** after T2, because the failing and repeated `/me` is part of the waiting time.

### T8 - UAT-07: PDF report header (P2, blocked)

Not started, and not started until the PM sends the logo file and one sample of the office's own header format. Then: one header block (logo, office name, report title, period), aligned for print, used on every report sheet.

**Question for the PM:** BE Dev 2 embedded a PUP seal in the Word and Excel files, while the report screens use `/pup-logo.png`. Should the printed header match those files exactly? If yes, please send that same logo file.

## 3. Order of work

1. T1 and T2 (UAT-03 with the front-end part of UAT-01): small and isolated.
2. T3 (UAT-04).
3. T4 and T5 (UAT-05 and UAT-06) together, because they share the report screens.
4. T6 (UAT-08), which can be slipped in at any point.
5. T7 measurements, and T8 as soon as the PM's file arrives.

## 4. What the front end is waiting for

| Item | From | Needed by |
|---|---|---|
| Logo and sample office header | PM | T8 |
| Whether the Word and Excel routes are deployed | BE Dev 1, asked for before noon of December 5 | T6 on the hosted system |
| Whether the older dashboard screens should use 5 instead of 20 for "too few to judge" | PM | before T3 is called finished (it changes figures already in the manuscript, so it is not changed without a decision) |
| Neon wake time and the Vercel and Neon regions | BE Dev 1 | T7 |
| Registry data on the hosted system | BE Dev 1 and PM | only to confirm the Registry screen afterwards |

## 5. Rules being followed

One commit per task, task ID first (`UAT-03: ...`). A unit test with every change, and `npm run ci` green before each push. No client names, e-mails or student numbers on any new screen or report. Philippine time everywhere, written-out dates, 12-hour times, plain service names and never service codes. No figure's meaning changed without its calculation note being updated and the PM being told. Nothing in BE Dev 2's finished export files is edited. The PM is told as soon as a screen changes, so the screenshots can be retaken.
