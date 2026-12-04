# Neon migration: Super Admin private report copies

Date: December 5, 2026
Service / database: **Oversight** (`apps/oversight-service`, the Oversight database on Neon)
Migration: `ReportsPrivateCopies1796800000000` (`apps/oversight-service/migrations/1796800000000-ReportsPrivateCopies.js`)
Who runs it: **BE Dev 1**, after a verified backup (same rule as [docs/database-migrations.md](docs/database-migrations.md))

## Summary

| Question | Answer |
|---|---|
| Is a DB change needed? | **Yes**, one migration on the Oversight database only. Identity, Core and Operations are untouched. |
| Order | **Migrate first, then deploy** the new Oversight + frontend code. |
| Does the new code break without it? | **Yes.** Every report read selects `owner_id`; without the column the Reports pages fail (500). |
| Does the old code break after it? | **No.** The migration only adds a nullable column, a check and partial indexes. The old code ignores them. |
| Data changed | Existing **Whole Office drafts** (`office_id IS NULL AND status = 'DRAFT'`) become the private copy of the Super Admin who generated them. Nothing else is rewritten. |
| Grants | No change needed: `ccms_logs_writer` already has table-level `SELECT, INSERT, UPDATE` on `reports`, which covers the new column. |
| Downtime | None expected. It is a small table; the statements take well under a second. |

## What the migration does

New rule: a report the Super Admin saves is their **private copy**. Only that Super Admin can see, download or delete it.
Nobody can publish it, and it never takes the office's draft slot or a version number.

On table `reports`:

1. `ADD COLUMN owner_id uuid` (nullable). `NULL` = the office's official line; set = a Super Admin's private copy.
2. Backfill: `UPDATE reports SET owner_id = generated_by WHERE office_id IS NULL AND status = 'DRAFT'`.
3. New check `reports_private_copy_ck`: a private copy is always `DRAFT` and never a correction
   (`owner_id IS NULL OR (status = 'DRAFT' AND supersedes_report_id IS NULL)`).
4. Rebuilds these indexes:
   - `reports_one_draft_uq`: now `... WHERE status = 'DRAFT' AND owner_id IS NULL`
   - `reports_version_uq`: now `... WHERE owner_id IS NULL`
   - new `reports_one_private_copy_uq`: one copy per (owner, office, service, period)
   - new `reports_owner_idx` on `owner_id` (partial)

`reports_one_published_uq` and `reports_values_ck` are unchanged.

## Before you start

- [ ] The PR with this migration is reviewed. The new code is **not deployed yet**: pause Vercel auto-deploy for
      Oversight and the frontend, or merge only after the migration.
- [ ] `DB_SYNCHRONIZE=false` in the hosted Oversight environment. **Never run `db:sync` against Neon.**
- [ ] You are in `apps/oversight-service`, with `DATABASE_ADMIN_URL` set **in your shell** (not in a committed file) to the
      Oversight **owner** connection string. Never use the `ccms_logs_writer` URL.

## Step 1. Backup (required)

In the Neon console, create a branch of the Oversight production branch named
`pre-private-copies-oversight-20261205`. Record the branch name and creation time.

Verify it: connect to the new branch and compare these counts with production:

```sql
SELECT count(*) FROM reports;
SELECT status, count(*) FROM reports GROUP BY status ORDER BY status;
SELECT count(*) FROM personal_reports;
SELECT count(*) FROM audit_log;
```

**Do not continue until the counts match.**

## Step 2. Pre-check (read-only, on production)

```sql
-- Rows the backfill will turn into private copies (Whole Office drafts):
SELECT report_id, period_type, period_from, period_to, generated_by, generated_at
FROM reports WHERE office_id IS NULL AND status = 'DRAFT';

-- Should be 0: a published Whole Office report was never possible (the Super Admin cannot publish).
SELECT count(*) FROM reports WHERE office_id IS NULL AND status <> 'DRAFT';

-- Should return no rows: the column must not exist yet.
SELECT column_name FROM information_schema.columns WHERE table_name = 'reports' AND column_name = 'owner_id';
```

Save the first result. Those are the rows you should see with `owner_id` set afterwards. If the second query is not 0, stop
and investigate: such a row would violate the new check, and the migration would fail and roll back.

## Step 3. Rehearse on the backup branch

Point `DATABASE_ADMIN_URL` at the **backup branch** from step 1, then:

```sh
export DB_TARGET=hosted
npm run migrate:show
```

- The first line prints the database, host and user (no password). Confirm it is the **backup branch**.
- `ReportsPrivateCopies1796800000000` must be the **only** `[ ]` (pending) migration. If others are pending, stop:
  they belong to another change and need their own review.

```sh
npm run migrate:run -- --confirm=<oversight database name>
npm run migrate:show        # every migration [X], "Up to date."
```

Run the step 5 checks on the branch. If anything fails, fix it before touching production.

## Step 4. Run on production

Point `DATABASE_ADMIN_URL` back at the **Oversight production branch**, then:

```sh
export DB_TARGET=hosted
npm run migrate:show        # confirm production, and only ReportsPrivateCopies1796800000000 is pending
npm run migrate:run -- --confirm=<oversight database name>
npm run migrate:show        # "Up to date."
```

The migration runs in a single transaction. If any statement fails, nothing is applied.

## Step 5. Verify

```sql
-- Column exists and is nullable uuid
SELECT data_type, is_nullable FROM information_schema.columns
WHERE table_name = 'reports' AND column_name = 'owner_id';
-- expect: uuid | YES

-- Check constraint
SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'reports_private_copy_ck';
-- expect: CHECK (((owner_id IS NULL) OR (((status)::text = 'DRAFT'::text) AND (supersedes_report_id IS NULL))))

-- Indexes
SELECT indexname, indexdef FROM pg_indexes
WHERE tablename = 'reports' AND indexname IN
  ('reports_one_draft_uq', 'reports_version_uq', 'reports_one_private_copy_uq', 'reports_owner_idx', 'reports_one_published_uq')
ORDER BY indexname;
-- expect 5 rows; one_draft_uq ends with "AND (owner_id IS NULL)", version_uq with "WHERE (owner_id IS NULL)"

-- Backfill: same rows as the step 2 list, now owned
SELECT report_id, owner_id = generated_by AS owned_by_creator
FROM reports WHERE office_id IS NULL AND status = 'DRAFT';
-- expect: every row true

-- Nothing else was touched
SELECT count(*) FROM reports WHERE owner_id IS NOT NULL AND office_id IS NOT NULL;
-- expect: 0

-- Row counts equal step 1
SELECT count(*) FROM reports;
SELECT status, count(*) FROM reports GROUP BY status ORDER BY status;
```

Then deploy the new Oversight and frontend code and smoke-test:

1. **Super Admin:** generate a Whole Office report, then **Save**. It shows as **"My copy"**, and CSV/Excel/Word download works.
2. **Office Head:** that copy does **not** appear in their list. Generate and **Publish** their own office report.
3. **Executive:** sees the Office Head's published report, and does **not** see the Super Admin's copy.
4. **Super Admin:** saving again for the same office and period after it was published still works (no "already published" error).

## Rollback

| Situation | What to do |
|---|---|
| Migration failed | Nothing was applied (single transaction). Read the error, fix it, retry. |
| Applied, new code not deployed yet, no private copies saved | `npm run migrate:revert -- --confirm=<oversight database name>`. This works only if `owner_id` is empty everywhere. If step 2 found Whole Office drafts, they now have `owner_id` and the revert refuses: see the next row. |
| Applied, and `owner_id` holds values | Revert is refused to protect data. **Preferred:** leave the schema (old code works with it) and roll back only the app deployment. If the schema must go back: export the private copies first (`SELECT * FROM reports WHERE owner_id IS NOT NULL`), then run with `CCMS_ALLOW_DATA_LOSS=ReportsPrivateCopies1796800000000`. Note that two private copies for the same period, or a copy next to an Office Head draft, will block the old `reports_one_draft_uq` index. Delete or export those rows first. |
| Anything unexpected | Restore from the step 1 Neon branch. This loses every write made after the backup, so keep the window short. |

## Record in the PR

- Execution date and time (Asia/Manila), executor, repository commit.
- Backup branch name, creation time, who verified it.
- `migrate:show` output before and after (it contains no credentials).
- The step 2 list of backfilled rows and the step 5 verification results.
