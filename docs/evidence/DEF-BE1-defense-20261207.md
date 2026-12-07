# Defense handoff: BE Dev 1 implementation and evidence

Date: December 7, 2026 (Asia/Manila).
Source: `CCCMS_DEFENSE_TAKEAWAYS_DEV_HANDOFF_12072026.md`.
Base: `codebase-for-deployment` at `46684f9`.
Work branch: `codex/be1-defense-takeaways`.

## Scope

BE Dev 1 only: DEF-12; backend analytics support for DEF-15; DEF-06 wording in Operations and generated reports. Analytics/report modules in Oversight are part of BE Dev 1's analytics/report responsibility. No complaint, identity, gateway, shared-package, frontend, production database or deployment changes were made.

DEF-13 frontend indicators and DEF-14 counters were not implemented. Existing transaction required-field validation remains enforced and is covered by the transaction tests. This is a backend handoff, not a claim of completed browser acceptance.

## DEF-12: explicit email choice

`POST /api/transactions` now requires the existing request field `client_has_no_email` as a real boolean on every new submission, including past transactions:

| Request choice | API behavior | Stored `transactions.client_has_email` |
| --- | --- | --- |
| `false` | A valid, nonblank email of at most 254 characters is required. A valid selected registry record may supply its saved address after server verification. A typed address takes precedence. | `true` |
| `true` | No address is accepted alongside the choice. A registry address never overrides this choice. No acknowledgement email is queued. | `false` |
| Missing, null, string or number | HTTP 400 with a field error; no transaction is added. | No row |
| Existing/imported row without a recorded choice | Remains readable and operable; no inferred choice or backfill. | `NULL` |

The old optional `CLIENT_EMAIL_REQUIRED` environment switch no longer controls validation. It is removed from `.env.example`. A missing choice is rejected even when an address was provided. Missing/bad addresses are refused before a transaction, tracking sequence or email is written.

The nullable column is added by `Def12ClientEmailChoice1796700300000`, appended to the ordered migration list, with matching entity metadata and `append-schema.json`. There is no default, data regeneration, email backfill or analytics-feed expansion. The choice is returned in authorized transaction detail responses only.

The existing acknowledgement/receipt implementation is retained. The existing printed acknowledgement consumes transaction data without requiring an email; browser printing was not exercised because frontend work is excluded.

## DEF-12: who can read `client_email`

| Reader | Detail access to client email |
| --- | --- |
| Super Admin | Any transaction |
| Office Head | Transactions of the office in the token |
| Office Staff | Transactions they started, including after an office move under the existing ownership rule |
| Another Office Head, another staff member, or another office's staff | HTTP 403 |
| Executive | Transaction access is read-only, with an explicit allowlist that omits email and the new choice |
| Anonymous | Authentication required |

Evidence: `test/def12-email-access.test.js` checks the role/office matrix, legacy rows, stored choices, no-email registry precedence, absent contact fields in every role's list and Executive detail, and omission of the synthetic email from audit/analytics payloads. Existing Executive, acknowledgement, receipt, analytics-export, notifications and reports tests provide regression coverage.

Source review: `transaction/access.js`, `list.js` and `dto.js` enforce the scope and detail-only fields. Analytics uses the shared explicit snapshot field list. Reports in Operations and Oversight select/project their reporting fields without client email; notifications use tracking/service/timing data. Client-directed mail uses the address as its delivery recipient, not as staff notification/report content.

## DEF-15: export data from the displayed response

The existing `GET /api/logs/analytics/insights/overview` gateway path (Oversight's `/api/analytics/insights/overview`) now adds `dashboard_export` for Super Admin, Executive and Office Head. Office Staff receive their existing overview without this field. Existing authorization, period resolution, office/service filters and private/no-store caching apply.

`modules/insights/dashboard-export.js` builds the export from the exact authorized response already being returned. It has no database access, second query, KPI calculation or separate period resolution.

The object provides:

- `csv`: quoted, formula-protected CSV content with scope, selected dates, generation time and sample-data disclosure.
- `rows`: numeric/boolean/null metrics with section, office, service, period and `source_path` into the same response. Includes overview pulse, compliance trend, service performance, service late-rate heatmap, office compliance heatmap and standard comparisons.
- `filename_base`: `dashboard-{office UUID or campus}-{from}-{to}-{MMDDYYYY}`, using the Manila generation date. Append `.csv` or `.pdf` in the consumer.
- `orientation: 'portrait'`, selected dates/period/term label, authorized scope and generation time for the print consumer.
- `sample_data: 'included'`: the current dashboard includes seeded and real transactions; the export preserves that exact rule. No new sample-data switch or alternative exclusion query is introduced.

Only explicitly listed metric fields are projected. No client/complainant contact, staff names/IDs, free-text reasons/replies, or raw transaction records enter the payload. Office Head exports inherit the forced own-office scope.

Frontend integration remains with FE: use this payload from the currently displayed overview, reuse DownloadReportMenu, and implement CSV download plus portrait Print / Save as PDF. Other dashboard panels (Operations models, ratings, staff totals, complaints) already have their own loaded responses; any frontend composition of those panels must use the displayed responses and existing role permissions. The added backend CSV covers the overview sections listed above; it does not claim to be a rendered export of every dashboard tab. Word and Excel remain in Reports. No new endpoint or gateway allowlist change is needed.

## DEF-06: BE Dev 1 wording

| Area | Change |
| --- | --- |
| Transaction requirements error | "before starting" becomes "before adding the transaction" |
| Outside-hours messages | "Start anyway?" becomes "Add anyway?" |
| Email choice messages | Required explicit choice and plain instructions for contradictory/missing values |
| Queue edit error | Replaces "modify" with an instruction to open the ticket on the original device before editing |
| Personal transaction report | Sentence-case "Transaction report" |
| Office report Word/Excel title | Sentence-case "Office accomplishment report" |
| Service-detail CSV and calculation note | "Tracking number" replaces "Transaction number" |
| Report submission-window errors | "edit" replaces "update" |
| Late-risk calculation explanation | "Build reproducible time samples" replaces "Create..." |

String review excludes SQL keywords, machine identifiers, comments and authoritative proper names. "Senior citizen" remains the official queue priority category; public wording is permitted by the glossary. "Correct with a new version" remains a report-version action, not a service standard label. No status, outcome, compliance calculation, API identifier or stored report figure was changed.

## Migration rehearsal

`apps/operations-service/test/def12-migration.test.js` builds a fully migrated pre-change local PostgreSQL database with two synthetic legacy transactions, closes its connections, copies it through PostgreSQL TEMPLATE, and runs only the new migration on the copy.

Verified:

- Both legacy rows are byte-for-byte equivalent after removing the added null field from comparison.
- The column is nullable boolean with no default; both old choices remain `NULL`.
- Up / down / up succeeds before choices are recorded.
- Revert refuses to erase either `true` or `false`.
- After clearing only the synthetic choices, down / up succeeds again.
- The new column produces no remaining entity schema difference. The same 91 unrelated schema-builder proposals are present before and after; no synchronization was run and this check does not certify pre-existing custom schema alignment.
- The source and copy test databases are dropped in cleanup. No hosted database was accessed.

The machine-readable rehearsal and final check counts are recorded in `DEF-BE1-defense-20261207.json` beside this note.

## Release dependencies

Implementation is local on the work branch. Before a release, follow `docs/database-migrations.md`: review the candidate, verify a hosted backup and rehearse against a hosted database copy, apply the reviewed migration before Operations code, and coordinate the frontend's explicit email-choice request field. Current frontend submissions without that field will receive HTTP 400 from this backend. The frontend Export menu and printing also remain FE work. Production deployment needs the PM's go; none was attempted.

## Final verification

- PASS: Operations regression: 625 tests, 0 failures.
- PASS: Migration on a database copy: 1 tests, 0 failures.
- PASS: Dashboard export and analytics: 37 tests, 0 failures.
- PASS: Report Word and Excel: 6 tests, 0 failures.
- PASS: Report wording and submission window: 30 tests, 0 failures.
- PASS: Analytics end to end: 3 tests, 0 failures.
- PASS: Operations lint and time-use check; final edited-file lint checks. Oversight lint has 0 errors and one pre-existing unused-disable warning in complaints, which is outside this scope.
- PASS: git diff --check and owner-scope diff review.

Command summaries: [test output](DEF-BE1-defense-tests-20261207.txt). Structured results: [JSON evidence](DEF-BE1-defense-20261207.json).

Status: BE Dev 1 backend implementation complete locally. Frontend/browser acceptance and hosted release remain separate owner/release steps.
