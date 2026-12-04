# Neon DB action items after `946e25f`

Date: December 4, 2026
Branch: `codebase-for-deployment`, at commit `946e25f` (pushed)
Scope: what, if anything, must change on the hosted Neon databases because of the commits now on this branch.

## Summary

| # | Item | Database | Needed? | Who |
|---|---|---|---|---|
| 1 | Our commit `946e25f` (Reports modal, Dashboard average time, report date cutoff) | none | **No DB change** | — |
| 2 | Migration `1796700200000-SeededReceipts` (from BE1 commits `ea67348`..`f677c31`) | `ccms_operations` | **Yes, before running the receipt seeder** | BE Dev 1, with PM approval |
| 3 | `REPORTS_PER_PERSON` grant shows/hides Reports for Office Staff (`ISSUE-REPORT.md`) | `ccms_identity` (read-only check first) | **Check only; fix only if a bad row is found** | BE / Super Admin |
| 4 | Failing test `s8-54-people-report-db.test.js:53` | local test DB only | **No Neon action** | — |

## 1. Our commit `946e25f`: no DB change

Checked: the backend part of the commit (`operations-service/src/modules/reports/people.js`, `my-log.js`,
`oversight-service/src/modules/reports/*.js`, new `report-period.js`) adds date validation and period handling only.
It adds no table, column, index, constraint or migration, and no new query against a table that does not already exist.
The frontend changes (Service Detail Report removed from the Generate Report modal; "N measured" under Average time on the
Dashboard) read fields the API already returns (`service_performance[].measured`, `average_minutes`).

Nothing to run on Neon for this commit.

## 2. Operations migration `1796700200000-SeededReceipts`

Came in with BE1's receipt-proof work (`docs/seeded-receipts.md` is the full procedure). It:

- replaces the `seed_runs_mode_ck` check constraint to allow mode `RECEIPTS`;
- creates table `seeded_receipts` (+ indexes `seeded_receipts_transaction_idx`, `seeded_receipts_run_idx`).

**Does the deployed app break without it?** No. At runtime only the seed tooling (`src/modules/seed/*`,
`scripts/seed-receipts.js`) and the local schema-sync helper (`after-sync.js`) touch `seeded_receipts`. The live API routes do
not. So deploying `946e25f` without this migration does not break pages; the migration is required **before the receipt seeder
is run** against the hosted demo.

**Note:** the same BE1 commits make proof of payment mandatory on completion of fee services (`RECEIPT_REQUIRED`,
`RECEIPT_LOCKED`). That is code, not schema, and it is live on deploy. Per `docs/seeded-receipts.md`, 3 open seeded fee rows on
the demo will need a receipt before they can be completed.

Steps (from `docs/seeded-receipts.md`; do not skip the gates):

1. Fresh, verified backups of Operations **and** Oversight; keep the earlier backups.
2. Rehearse on a disposable Neon branch first:
   ```text
   npm run db:migrate:show     # confirm 1796700200000-SeededReceipts is the only pending Operations migration
   npm run db:migrate          # on the rehearsal branch
   ```
3. Get approval for the concrete rollout, then run the same migration on the demo `ccms_operations`
   (project `morning-wind-47114114`, branch `br-autumn-heart-b3rh3v8j`).
4. **Never** schema-sync the hosted demo.

Verify after migrating:

```sql
-- ccms_operations
SELECT to_regclass('public.seeded_receipts') AS table_exists;
SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'seed_runs_mode_ck';
-- expect: CHECK (mode IN ('IMPORT','APPEND','REMOVE','REMOVE_RUN','RECEIPTS'))
SELECT indexname FROM pg_indexes WHERE tablename = 'seeded_receipts';
```

## 3. `REPORTS_PER_PERSON` grant: check before fixing anything

`ISSUE-REPORT.md` suspects that a grant's `office_id` differs from the staff account's `office_id`. The grant check in
`packages/ccms-shared/src/grants.js` only counts grants whose `office_id` equals the user's office, so a mismatch would give a
403 even though `/me` lists the grant.

**Correction to `check-grant.sql` / `debug-grant-mismatch.sql`:** they `JOIN offices`, but `offices` lives in the **Core**
database, not Identity. Run on `ccms_identity` they will error. Use this Identity-only version (read-only):

```sql
-- ccms_identity, read-only
SELECT g.grant_id, a.account_id, a.full_name,
       a.office_id AS account_office_id, g.office_id AS grant_office_id,
       (a.office_id = g.office_id) AS office_matches,
       g.permission_key, g.status, g.ends_on,
       (g.ends_on >= (now() AT TIME ZONE 'Asia/Manila')::date) AS not_expired
FROM account_permission_grants g
JOIN accounts a ON a.account_id = g.account_id
WHERE g.permission_key IN ('REPORTS_PER_PERSON', 'EXPORT_CSV')
  AND g.status = 'ACTIVE'
ORDER BY a.full_name, g.granted_at DESC;
```

What to do with the result:

- **All rows `office_matches = true` and `not_expired = true`:** no DB fix. The problem is the frontend/caching one in
  `ISSUE-REPORT.md` (sidebar re-fetching `/me` on every navigation). Fix in code, not in Neon.
- **A row with `office_matches = false`** (for example, the staff member moved office after the grant): end that grant through
  the app (Super Admin revokes, staff requests again, Super Admin approves), so the audit trail stays intact. Only if the app
  cannot do it, and with a backup and approval:
  ```sql
  UPDATE account_permission_grants
     SET status = 'REVOKED', ended_at = now(), ended_by = '<super admin account_id>'
   WHERE grant_id = '<grant_id>' AND status = 'ACTIVE';
  ```
  Then re-grant through the app. Do not edit `office_id` on the existing row in place.
- **A row with `not_expired = false` but still `ACTIVE`:** it is already treated as expired; re-grant through the app.

The grant cache in the services is about 10 seconds; no restart is needed after a change.

## 4. Failing test `s8-54-people-report-db.test.js:53`: not a Neon issue

`apps/operations-service/test/s8-54-people-report-db.test.js:53` fails (`2 !== 3`) on the local test database. It already
failed at `65b094f`, before both BE1's commits and `946e25f`, and still fails with the old `people.js`. It runs against the
local test DB created by the test helpers, never against Neon, so there is nothing to change on Neon. It needs a separate
code/test investigation.

## Do not

- Run `db:sync` / schema sync against any hosted Neon database.
- Run `UPDATE`/`DELETE` on hosted data without a fresh verified backup and approval.
- Run the receipt seeder with `--write` before the migration in item 2 and the PM-approved dry run.
