# Migrate the CCCMS Reports workflow on Neon

Run this procedure against the **Oversight** database. The report release changes three tables there and adds two database functions for draft deletion. Use the Oversight workspace command from the repository root. It runs **every pending Oversight migration** in timestamp order. Review the whole pending list before applying it.

| Migration | Effect |
| --- | --- |
| `PersonalReports1796100000000` (prerequisite) | Creates `personal_reports` for saved figures, inclusive report dates and draft or published status. |
| `SubmissionWindows1796200000000` | Creates one schedule per office, with opening and closing timestamps, a version and runtime grants. |
| `ReportsOfficeServiceScope1796300000000` | Makes `reports.office_id` nullable for Whole Office, adds service ID and name, and rebuilds the uniqueness indexes to include scope. |
| `PersonalReportsKind1796400000000` | Gives existing rows the kind `person`. New staff reports use `transaction`. Draft and published uniqueness now includes the kind. |
| `SubmissionWindowBoundaries1796500000000` | Requires configured windows to have two ordered boundaries. A legacy row with both timestamps empty remains valid. |
| `DeleteDraftReports1796600000000` | Adds `delete_draft_report(uuid)` and `delete_personal_draft_report(uuid)` (SECURITY DEFINER). They delete a row only while its status is `DRAFT`, and only the runtime role `ccms_logs_writer` may run them. Raw `DELETE` on reports stays denied, so published reports cannot be removed. No table or data changes. |

**What did not change:** the `reports`, `personal_reports` and `submission_windows` structure, the uniqueness indexes, the grants on those tables and the migration run procedure. Report ordering by generated time (`generated_at DESC`) is application code only and needs no migration or index.

## 1. Select the target and inspect its history

Rehearse on a Neon branch copied from the intended target. For the production run, record a verified backup or recovery point and repeat the target checks. Branches can share a database name, so verify the **endpoint hostname as well as the database name**.

In the Neon console, open **Connect**, select the branch, Oversight database and schema-owner role, and turn off connection pooling. Keep the TLS options from the direct connection string. Supply it to the PowerShell session as `DATABASE_ADMIN_URL` through your secret manager. [Neon connection instructions](https://neon.com/docs/connect/connect-from-any-app)

From a checkout of the release with its npm dependencies installed, run this read-only check:

```powershell
if (-not $env:DATABASE_ADMIN_URL) { throw 'Load the direct Oversight owner URL into this session first.' }
$env:DB_TARGET = 'hosted'
$env:DB_SYNCHRONIZE = 'false'
npm run migrate:show --workspace=apps/oversight-service
```

Match the printed host, database and role to the Neon target. Set the confirmation value to the **actual database name**:

```powershell
$oversightDatabase = Read-Host 'Confirmed Oversight database name'
```

- **Tracked database.** Review all `[ ]` entries, including any older prerequisites. If a row shows `[?]`, reconcile the release checkout with the database history first.
- **Empty database intended for initialization.** The runner creates the full Oversight schema from the baseline. Confirm that initialization of the entire schema is intended.
- **Existing tables with no tracked history.** Run `npm run migrate:check-baseline --workspace=apps/oversight-service`. If the baseline matches exactly, record it with `npm run migrate:baseline --workspace=apps/oversight-service -- "--confirm=$oversightDatabase"` and run `migrate:show` again. If the fingerprint differs, resolve the differences through the repository’s [baseline adoption procedure](database-migrations.md) before running migrations.

## 2. Check existing schedules and apply

In the Neon SQL Editor on the same branch and database, run `SELECT to_regclass('public.submission_windows');`. If the table exists, the following query must return **zero rows** for the final constraint to succeed. Resolve any returned office’s schedule with its owner before proceeding.

```sql
SELECT office_id, opens_at, closes_at
FROM public.submission_windows
WHERE (opens_at IS NULL) <> (closes_at IS NULL)
   OR opens_at >= closes_at;
```

Before the run, record row counts for the existing `reports` and `personal_reports` tables so you can compare them during a quiet deployment window. Then apply the reviewed pending list:

```powershell
npm run migrate:run --workspace=apps/oversight-service -- "--confirm=$oversightDatabase"
if ($LASTEXITCODE -ne 0) { throw 'Migration stopped. Inspect migrate:show before retrying.' }
npm run migrate:show --workspace=apps/oversight-service
```

## 3. Verify the release

Expect `[X]` for all six migrations above and `Up to date.` from the runner. Row counts must match the pre-run counts, because no migration changes report rows. In the SQL Editor, inspect the active schedule check, the two personal-report indexes and the draft-delete functions:

```sql
SELECT pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'public.submission_windows'::regclass
  AND conname = 'submission_windows_window_ck';

SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN ('personal_reports_one_draft_uq', 'personal_reports_one_published_uq');

SELECT proname, prosecdef
FROM pg_proc
WHERE proname IN ('delete_draft_report', 'delete_personal_draft_report');
```

Both functions should be listed with `prosecdef = true`.

The constraint should permit two null boundaries or two timestamps with opening earlier than closing. Both unique indexes should include `person_id, kind, period_from, period_to`, with separate predicates for `DRAFT` and `PUBLISHED`.

On the rehearsal branch with the matching app release, reopen a saved report and check its dates. As staff, save a Transaction Report with no schedule. Then configure an open window for that office and publish the draft. Confirm that the same report ID now has status `PUBLISHED`, a publication timestamp and its original Generated time. Then delete a draft from the row's three-dot menu and confirm it disappears. Confirm that a published report offers only **View**.

## If a migration fails

Each migration commits separately. Run `migrate:show` to identify the first pending migration, correct the reported cause, and retry the same run command. Earlier successful migrations stay recorded. Reverting scope or kind after new reports exist can fail or discard report information. Reverting `DeleteDraftReports` only drops the two functions; the app's draft Delete then fails until it is re-applied. If recovery requires restoring a backup, validate it on a separate branch and account for writes since the recovery point before switching the application.
