# Reports workflow implementation

This document reflects the implemented CCCMS reports workflow. It supersedes the earlier read-only/staff-no-submission plan.

## Role scopes

| Role | Generate options | Scope |
| --- | --- | --- |
| Super Admin | Office Report; Report by Person | Selects **Whole Office** or one named office. Whole Office is an explicit server flag and combines every office. |
| Office Head | Office Report; Report by Person | Assigned office is read-only. Selects **Whole Service** or one service in that office. |
| Office Staff | Transaction Report | Assigned office is shown read-only. The Operations service and personal-report APIs derive the staff member and office from the bearer token. |

The server repeats all office/service/ownership checks for preview sources, saved reports, export/read access, schedules, and publication. Super Admin has this report-generation access directly; it does not depend on an office assignment.

## Periods and dates

All Report and Transaction Report period menus contain Weekly, Monthly, Half-year, Annual, Custom dates, and Academic term. School year is not a report-period choice.

- Transaction Report defaults to the current Asia/Manila half-year.
- Weekly, monthly, half-year, and annual periods calculate an inclusive read-only end date from the selected start/reference date. Monthly calculation includes leap-day February.
- Custom dates allow both inputs and reject a start after the end.
- Academic term opens a separate term selector backed by the existing calendar API. It has loading, empty, and error states; a valid selected term supplies the read-only From and To values. Switching away clears the selected term.
- Stored reports retain their saved inclusive From/To dates when reopened.

## Staff drafts and publication

`personal_reports` stores both Report by Person and staff Transaction Report snapshots. The `kind` discriminator is `person` or `transaction`; its partial unique indexes include `(person_id, kind, period_from, period_to)`.

- `DRAFT` is created or refreshed by `POST /api/logs/reports/personal`.
- A retry without a report ID finds and refreshes the same draft; a retry with a report ID updates that exact owned draft.
- `PUBLISHED` is set by `POST /api/logs/reports/personal/:id/publish`. A repeat after a lost response succeeds idempotently without changing `published_at`.
- Transaction Report figures are fetched server-to-server from Operations' token-scoped `/api/reports/my-log`, so Oversight never trusts a caller-provided office or staff identifier.

The staff preview has Cancel, Save as draft, Publish, and Print / Save as PDF. Save stays available regardless of the submission window. The print-only report sheet excludes the action toolbar.

## Submission windows

`submission_windows` contains one optimistic-locked schedule per office: `office_id`, `opens_at`, `closes_at`, `version`, audit metadata. A missing schedule disables staff publication.

- Super Admin may manage any office's schedule; Office Head may manage only the assigned office; Office Staff can read only their applicable schedule.
- The UI displays and inputs dates in Asia/Manila. Both values are required, and close must be later than open.
- The publish interval is `[opens_at, closes_at)`. The preview gives a disabled-button reason before opening, after closing, on lookup failure, or when no schedule exists.
- `publishPersonalReport()` locks the owned draft and checks the live schedule again. If it has closed, it returns `SUBMISSION_WINDOW_CLOSED` and leaves the draft untouched.

`1796200000000-SubmissionWindows.js`, `1796300000000-ReportsOfficeServiceScope.js`, `1796400000000-PersonalReportsKind.js`, and `1796500000000-SubmissionWindowBoundaries.js` provide the append-only hosted-database migration path.

## Verification coverage

The automated reports checks cover:

- Super Admin Whole Office/named-office generation, Office Head Whole Service/named-service generation, mutual-exclusive Whole Office payload validation, and term scope preservation.
- Inclusive date calculations, including February 29; six period choices without School year; academic-term date population and validation.
- Staff draft retry convergence, explicit draft updates, publication idempotency, closed/no-schedule rejection with draft preservation, and one-record publication.
- Schedule authorization, required bounds, close-after-open validation, optimistic locking, and Office Staff read-only scope.
- Transaction Report wording in preview, saved-report rows, and print; existing report printing/export behavior remains covered by report tests.
