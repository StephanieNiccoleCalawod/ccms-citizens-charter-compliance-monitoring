# BE Dev 1 hand-off: Neon migration for Report Format previews

**Service:** Oversight (`apps/oversight-service`)
**Migration:** `ReportPreviews1797100000000`
**Kind:** additive (one new table, one index, grants). No existing table, column, role or row changes.

## 1. What to hand over

| File | Change |
| --- | --- |
| `apps/oversight-service/migrations/1797100000000-ReportPreviews.js` | New migration |
| `apps/oversight-service/migrations/index.js` | Import added, and `ReportPreviews1797100000000` appended last in `migrations` |

No earlier migration was edited or reordered (the list is append-only).

The report format and snapshot are stored inside the existing report JSON. This migration is the only schema change required by the Report Format feature.

## 2. What the migration does

```sql
CREATE TABLE IF NOT EXISTS report_previews (
  token_hash varchar(64) PRIMARY KEY,
  actor_id   uuid        NOT NULL,
  report     jsonb       NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS report_previews_expires_idx ON report_previews (expires_at);
REVOKE ALL ON report_previews FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON report_previews TO ccms_logs_writer;
```

- Idempotent (`IF NOT EXISTS`).
- `down` refuses to drop the table if it contains rows.
- Purpose: server-side, owner-bound, expiring storage for report previews, so large Detailed reports are not carried inside a URL token.

## 3. Steps on Neon (BE Dev 1)

Follow `docs/database-migrations.md` and the Oversight README. Hosted writes are run only by BE Dev 1 after a verified backup.

1. Take and verify a backup of the Oversight database.
2. Connect as the **schema owner** (`DATABASE_ADMIN_URL`), never as `ccms_logs_writer` or `ccms_oversight_app`.
   Rehearse first on the Neon backup branch (or a scratch restore of the dump) with `--confirm=<that database name>`, as required by `docs/database-migrations.md` step 4.
3. If the hosted database has never been baselined: `npm run migrate:check-baseline`, review any difference, then `npm run migrate:baseline -- --confirm=<database name>` (add `--accept-extra` only after reviewing extras). Do not adopt if the grants differ until reviewed.
4. `npm run migrate:show` to list pending migrations.
5. `DB_TARGET=hosted npm run migrate:run -- --confirm=<database name>`. This applies every pending migration in order, not only this one.
6. `npm run migrate:show` again. It must print `Up to date.` with `ReportPreviews1797100000000` marked `[X]`.
7. Never use `db:sync` on Neon. It is refused for hosted targets.

## 4. Verify after running

- `report_previews` exists and `\dp report_previews` shows `ccms_logs_writer` with `SELECT, INSERT, DELETE` only and no `PUBLIC` access.
- Row counts of existing report tables are unchanged.
- Generate a Summary preview as Office Head, then Super Admin. Save and reopen it.

## 5. Rollout flag

The dropdown is hidden unless the Oversight environment has `REPORT_FORMAT_PREVIEWS=true`. It defaults to off. Previously saved formats stay readable regardless of the flag. Enable it only after the migration is confirmed on Neon.

## 6. Checked locally on 2026-12-11

- Local Oversight database (`ccms_oversight`, `DB_TARGET=local`): `migrate:show` lists all 21 migrations as applied, including `ReportPreviews1797100000000`, and prints `Up to date.`
- No other `CREATE TABLE`, `ADD COLUMN` or `ALTER TABLE` for the report feature exists in `apps/oversight-service/src` beyond the pre-existing Sprint 4 `audit_log` change.

## 7. Not verified

- This migration has **not** been run against Neon. Its current migration state is unknown, so earlier pending migrations (for example `ComplaintReferenceWiden` and `ComplaintEmails`) may also apply when `migrate:run` is executed.
- The Neon backup, baseline state and grants have not been inspected.
- These changes are **not committed** to git yet.
