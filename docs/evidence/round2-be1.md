# Round 2 BE 1 handoff

Branch `be1-final-revisions-20261215` started at `030d8db`. The scope is Operations, shared notice names, local tests and read-only hosted checks. The Git deployment exclusion in each app applies only to this branch. No hosted migrations, key changes, scheduler activation or live mail tests are part of this change.

## REV-04 transaction controls

| Item | Evidence |
| --- | --- |
| S1 | `apps/operations-service/test/final-revisions.test.js` supplies a forged starter, office, status and compliance result. The authenticated starter, actual office, open state and null compliance win. |
| S4 | Two completions with different request keys get one 200 and one 409. The new hold versus complete race also checks one 200, one 409, the winning database state and one matching audit event. |
| S5 | The same suite checks hold, resume, complete, cancel, receipt upload and receipt deletion on both completed and cancelled records. Each returns 409. A blanket update trigger would also block legitimate post-completion timing calculations and email bookkeeping. Keep the guarded writes. |
| S7 | `requireTransactionWrite` already uses one PostgreSQL rate-limit bucket per authenticated account across writes. The 31st attempt in the minute receives 429. Tests check cross-route enforcement and a separate account's allowance. |
| S10 | `src/modules/ratings/ratings.js` uses Node's randomInt for 12 characters. An atomic update requires an unused code less than 30 days old. Tests cover format, sample uniqueness, expired codes and reuse. |

## REV-06 Operations

- Shared notice constants and contract tests match BE 2's `be2-rev06-foundation` branch. Merge or coordinate that branch for the actual Identity endpoint, migrations and settings UI integration. Operations sends the service key directly to Identity, with no gateway or user-provided address.
- The scanner uses the bell's working-time and risk calculations. It checks the office, transaction owner and role. Staff see their own open items only. Office Heads and explicitly office-scoped Super Admins can receive the high-risk summary. Executives are excluded. Only an explicit enabled value from Identity permits sending.
- Keys are `deadline:<transaction>:<occurrence>`, `overdue:<transaction>:<occurrence>`, `high_risk:<transaction>:<occurrence>` and `many_high_risk:<office>:<occurrence>`. The bell's DEADLINE maps to TIME_80. A valid scan must observe a clear before a new occurrence begins. Changes that occur entirely between scans may be missed.
- One row per recipient and occurrence. A new scan checks the current score, and the sender rechecks Identity and open transaction scope. No address is stored. The stored message uses fixed subjects, the bell sentence and frontend links.
- The job claims at most 50 due deliveries per invocation. Transient mail failures wait 15 minutes, up to five attempts. Resend uses a stable idempotency key and the existing safe retry window. SMTP cannot guarantee exactly-once acceptance after a connection loss. Review `SMTP_UNCERTAIN` against provider records before any manual resend. Do not automatically reset delivery records.

### Local verification

On December 19 the Operations and shared-library run passed 724 tests with no failures or skips. After adding loopback SMTP coverage and tightening the sender and rate-limit tests, a focused rerun passed all 61 tests in the six files below. These runs overlap. The Operations build included the protected notice job.

```sh
node --test --test-concurrency=3 test/final-revisions.test.js test/cc057-ratings.test.js test/receipt.test.js test/jobs.test.js test/rev06-notice-emails.test.js ../../packages/ccms-shared/test/notices.test.js
```

PostgreSQL 18 ran locally. The migration test reverted empty tables, recreated them, then verified that a populated revert was refused. The SMTP test used the real risk scorer with a simulated working-time response, a simulated Identity directory and a loopback server. One overdue alert, five deadline warnings, five high-risk alerts and one office summary arrived. Repeating the scan delivered zero additional messages. External mailbox delivery, SPF/DKIM and signed-in browser navigation remain rollout checks.

Use an isolated PostgreSQL server that allows creation of disposable test databases. Set `TEST_PG_URL` to its local admin URL. From `apps/operations-service`, run the following.

```sh
node --test --test-concurrency=3 "test/**/*.test.js" "../../packages/ccms-shared/test/**/*.test.js"
npm run lint
npm run check:time
npm run build
```

### Rollout after approval

1. Keep `NOTICE_EMAIL_PHASE=off`. Check the pending list using each service's `npm run migrate:show` with its migration role. Record backup identifiers and verify restore access. Back up queue data before any removal. Rehearse against disposable copies, including checking report and transaction counts and restoring the backup. The local empty-table rehearsal does not replace this step.
2. Review the full pending list before `npm run migrate:run`. It applies **all** pending migrations. Coordinate Operations `RemoveQueueModule1797400000000`, `TransactionWriteRequests1797400100000` and `NoticeEmails1797552000000` with Oversight's queue wait removal and `ReportPreviews1797100000000`, and BE 2's Identity changes. Stop on unexpected entries. Recheck migration status and runtime access after each approved run. The notice migration refuses to drop populated tables.
3. Set `PUBLIC_BASE_URL` to the frontend origin. Configure `IDENTITY_URL`, `SERVICE_KEY`, `CORE_URL`, `CRON_SECRET`, and `EMAIL_FROM` in the service environment. For `NOTICE_EMAIL_PROVIDER=smtp`, supply SMTP host, port and credentials. For `resend`, use `RESEND_API_KEY`. Verify sender, SPF and DKIM with the PM. Confirm default-on and per-type opt-out before activation.
4. Enable `NOTICE_EMAIL_PHASE=phase1` on a test environment first. Schedule authenticated GET requests to `/api/jobs/notice-emails` every five minutes with a bearer cron secret on a supported scheduler. Alternatively run one `npm run schedule:notice-emails` process on an always-on worker with only `OPERATIONS_URL` (direct service origin) and `CRON_SECRET`. Do not run both. The worker is opt-in. No hosted schedule is enabled by this branch.
5. Verify one overdue and one 80% email with a real test account, the actual Identity settings and working authenticated links. Repeat with `all` for both high-risk types. Verify one message per occurrence, no repeat on a second run, permission changes, opt-out, empty address, no citizen details and recovery after failure. Check for existing open alerts before enabling a live scan. Setting the phase to `off` stops new scans and retries.

## Read-only hosted observations

Checked December 19, 2026. These observations concern the existing hosted configuration, independently of the new code.

- **S11**. The gateway and four backend projects have `REQUIRE_TLS=true` in production. Identity has `COOKIE_SECURE=true`. HTTPS HEAD responses from all six production origins included HSTS. The frontend root returned 200 and service roots returned 404 with HSTS. This checks headers only.
- **S12**. Four distinct service runtime login roles exist on the respective Neon default branches. None owns public tables, can create in public, truncate public tables, bypass row security, create roles or databases, or has superuser status. DELETE privileges cover 13 of 14 Identity, 21 of 22 Operations, 20 of 21 Core and 13 of 15 Oversight public tables. Review these grants against the write paths. No runtime sessions were visible during the check. The actual deployed login and minimum necessary rights remain unconfirmed.
- **REV-05**. Core's default production branch returned four machine-key metadata rows. Two FMS records were revoked. One active FMS key expires February 9, 2027 UTC and one active SMS key expires February 4, 2027 UTC. Both are production `read-calendar` keys. Core's ACMS integration uses the name SMS internally (see `apps/core-service/test/sms-terms-client.test.js`). No other active callers were returned. No key was revoked.
- **REV-05 endpoints**. Production contains `FMS_URL` and `SMS_URL`. `AUDIT_URL` is absent. Core's calendar sync uses `SMS_URL` first and accepts the old `AUDIT_URL` as a fallback. Secret destination values were not read or tested. Separate staging and preview settings were not verified.

Repeat the metadata check in each additional approved environment without retrieving key material.

```sql
SELECT caller, environment, scope, revoked_at, expires_at
FROM machine_keys
ORDER BY environment, caller, expires_at;
```
