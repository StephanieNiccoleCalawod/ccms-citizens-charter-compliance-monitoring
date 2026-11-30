# Neon database migration — full inspection (2026-11-30)

Branch `codebase-for-deployment`, HEAD `c01dc63` **plus uncommitted working-tree changes** (see §1, the
single most important finding). This updates `docs/evidence/neon-pending-migrations-20261127.md`, which is now
3 days stale and misses 5 migrations.

**Scope caveat (same as the 2026-11-27 doc):** I do **not** have hosted Neon credentials or dashboard access.
Everything about the hosted side below is inferred from the migration files, `git` state, and the existing
evidence docs — not from querying the hosted databases. Every "pending on Neon" line must be confirmed with
`npm run migrate:show` against the real hosted database. What I *can* state with certainty is the state of the
**codebase** (committed vs not, registered vs not, test/parity coverage), and that is where the real problems are.

The good news first: the migration *framework* is healthy. Every migration file is registered in its
`migrations/index.js`, the CI revert-order lists (`scripts/migrations.test.mjs`, `scripts/tt2-migrations.test.mjs`)
and the `db:sync` parity layer (`apps/operations-service/src/lib/after-sync.js`) are all updated for the newest
work, and the guards (`assertMigrationObjects`, `assertColumnsEmptyBeforeDrop`, `assertTablesEmptyBeforeDrop`,
`CCMS_ALLOW_DATA_LOSS`) are in place. The problems are **deployment/operational**, not broken migration code.

---

## 0. TL;DR — ano ang kailangang ayusin (priority order)

| # | Item | Severity | Where |
| --- | --- | --- | --- |
| 1 | **3 Operations queue migrations are uncommitted** (untracked working-tree files). They are NOT in the deployment branch. If the branch deploys as-is, the Operations app code breaks against its own database. | 🔴 Blocker | §1 |
| 2 | Hosted Neon baseline has **never been adopted or verified** (`migrate:check-baseline` never run on hosted; no backup evidence). The whole framework is unproven against the real databases. | 🔴 Blocker | §2 |
| 3 | **5 migrations added since the last Neon doc** are pending on hosted (3 Operations + 1 Core + 1 Identity), on top of the 5 the old doc already named. | 🟠 High | §3 |
| 4 | `S858CharterFeeBackfill` is a **data-writing** migration (UPDATEs `services`, inserts `audit_outbox`). Needs PM sign-off + verified backup; irreversible `down()`. | 🟠 High | §4 |
| 5 | `QueueTicketCancellation` **rewrites the `queue_tickets_values_ck` CHECK** (drop + re-add → table validation under ACCESS EXCLUSIVE lock). Do in a maintenance window. | 🟡 Medium | §4 |
| 6 | Run order & intra-service dependency must be respected: **Identity → Core → Operations**, and within Operations **QueueDeviceToken must precede** MultiServiceVisit/Cancellation. | 🟡 Medium | §5 |
| 7 | Neon mechanics: use the **direct (unpooled) admin endpoint**, `DB_TARGET=hosted`, `--confirm=<db>`; `-pooler` endpoints are refused for writes. | 🟡 Medium | §6 |

---

## 1. 🔴 BLOCKER: three Operations migrations are not committed

`git status` on `codebase-for-deployment` shows these three files as **untracked** (new, never committed):

```
apps/operations-service/migrations/1795478500000-QueueDeviceToken.js
apps/operations-service/migrations/1795900000000-QueueMultiServiceVisit.js
apps/operations-service/migrations/1795950000000-QueueTicketCancellation.js
```

And the files that *wire them in* are **modified but uncommitted**:

```
 M apps/operations-service/migrations/index.js          (imports/registers the 3 above)
 M apps/operations-service/src/lib/after-sync.js         (db:sync parity for the 3 above)
 M apps/operations-service/src/lib/entities/index.js     (device_token_hash, visit_id, cancel columns, queue_ticket_services)
 M scripts/migrations.test.mjs                           (revert-order list)
 M scripts/tt2-migrations.test.mjs                       (revert-order list)
```

**Why this is a blocker.** The committed HEAD (`c01dc63`) of Operations has its newest migration at
`1795478400000-S850TrainingExclusions`. But the committed Operations **application code** on this branch already
reads/writes `device_token_hash`, `visit_id`, `queue_ticket_services`, and the `CANCELLED` status (public
ticketing, multi-service selection, cancellation). If the branch is deployed and Operations is migrated to its
committed state, the app references columns/tables/enum values its own migrations never created → runtime errors
(exactly the failure class the 2026-11-27 doc saw on `/offices`, but self-inflicted).

Contrast: Core and Identity are **clean** — their new migrations are already committed (see §3), only Operations is not.

**Fix:** commit the three migration files together with their five wiring files (and the related Operations
app-code + frontend changes) as one reviewed change *before* any hosted migration run or deployment. After
committing, re-run `npm run test:safety` (see §7) so the committed tree is proven green.

---

## 2. 🔴 BLOCKER: hosted baseline never adopted or verified

Per `docs/database-migrations.md` §5 and `docs/evidence/neon-pending-migrations-20261127.md`, against the **real
hosted Neon databases**:

- `migrate:check-baseline` has **never been run** → whether each hosted DB is in state A (exactly Sprint-4

baseline), B (Sprint-5 columns already present via the interim script), or C (anything else) is **unknown**.

- **No backup evidence** exists yet (AC5 pending). BE Dev 1 owns the first hosted execution after a verified backup.
- Hosted PostgreSQL major version is unconfirmed; the baseline was captured on PG 16, and PG 18 records NOT NULL

differently (the fingerprint already normalizes for this, but version-dependent `changed` lines must be reviewed,
  not assumed to be state C).

So "apply the pending migrations" is not yet a safe single step: the framework must first **adopt** the baseline
(`migrate:baseline`, bookkeeping only) on each hosted DB, which can only happen after a read-only
`check-baseline` confirms the hosted schema actually matches. If `check-baseline` reports **state C**, do not
adopt — use the approved `migrate:sprint5` fallback + backup and report to the PM (template in
`docs/database-migrations.md` §5).

---

## 3. Complete migration inventory and pending-on-Neon status

"New since 2026-11-27 doc?" marks migrations the previous Neon analysis did not know about. "Committed?" is the
`git` state on this branch. "Pending on Neon?" is **inferred** — confirm with `migrate:show`.

### Identity service (9 migrations)

| Migration | Adds | New since 11-27? | Committed? | Pending on Neon? |
| --- | --- | --- | --- | --- |
| `IdentityBaseline1793491200000` | baseline schema | — | ✅ | adopt via baseline |
| `Cc046AccountPosition1794225600000` | `accounts.position` + check | — | ✅ | presumably applied |
| `Cc046TrimmedPosition1794300400000` | stronger position check | — | ✅ | presumably applied |
| `Cc056PermissionSwitches1794650000000` | `permission_switches`, `account_last_login` | — | ✅ | presumably applied |
| `ClerkAccountLinks1795100000000` | clerk link table | — | ✅ | presumably applied |
| `Def19OptionalEmployeeNo1795200000000` | `employee_no` nullable (still unique) | — | ✅ | **likely pending** (named by handoff) |
| `ClerkInvitations1795300000000` | clerk invitations | — | ✅ | presumably applied |
| `AccessRequests1795400000000` | `access_requests`, `account_permission_grants` | — | ✅ | **likely pending** (named by handoff) |
| `OfficeScopedPermissionSwitches1795700000000` | `permission_switches.scope`, `permission_switch_offices` | 🆕 **yes** | ✅ (commit `d817060`) | **likely pending** |

### Core service (8 migrations)

| Migration | Adds | New since 11-27? | Committed? | Pending on Neon? |
| --- | --- | --- | --- | --- |
| `CoreBaseline1793491200000` | baseline schema | — | ✅ | adopt via baseline |
| `Cc048OfficeSchedules1794300000000` | office schedules + version counters | — | ✅ | presumably applied |
| `Cc058CalendarReasons1794441700000` | calendar reasons | — | ✅ | presumably applied |
| `Cc047AllowedClientTypes1794528000000` | allowed client types | — | ✅ | presumably applied |
| `S853OfficeBackdatePermission1795478500000` | `offices.allow_backdated_transactions` | — | ✅ | **likely pending** (the `/offices` fix) |
| `S858ServiceHasFee1795478600000` | `services.has_fee` | — | ✅ | **likely pending** |
| `S864TermAcademicYear1795679000000` | `term_dates.academic_year` | — | ✅ | **likely pending** |
| `S858CharterFeeBackfill1795852800000` | **data backfill** (see §4) | 🆕 **yes** | ✅ (commit `647d843`) | **likely pending — data-writing** |

### Operations service (20 migrations)

| Migration | Adds | New since 11-27? | Committed? | Pending on Neon? |
| --- | --- | --- | --- | --- |
| `OperationsBaseline1793491200000` … `S850TrainingExclusions1795478400000` (17 migrations) | baseline + CC050/CC046/CC051/CC038/TT2/CC043/CC044/CC049/TT1/CC052/CC039/CC040/CC045/CC057/S850 | — | ✅ | mixed; confirm with `migrate:show` |
| `QueueDeviceToken1795478500000` | `queue_tickets.device_token_hash` + partial unique index | 🆕 **yes** | ❌ **UNCOMMITTED** | pending **and not yet in branch** |
| `QueueMultiServiceVisit1795900000000` | `queue_tickets.visit_id`, `queue_ticket_services` table (see §4) | 🆕 **yes** | ❌ **UNCOMMITTED** | pending **and not yet in branch** |
| `QueueTicketCancellation1795950000000` | cancel columns + `CANCELLED` status + CHECK rewrite (see §4) | 🆕 **yes** | ❌ **UNCOMMITTED** | pending **and not yet in branch** |

### Oversight service (9 migrations)

All committed; nothing new on this branch (newest `Cc055NotificationReads1795000000000`). Still worth an
independent `migrate:show` against hosted Oversight as a sanity check — the repo simply has nothing newer to apply.

---

## 4. Per-migration risk notes (the ones that touch data or revalidate)

### `S858CharterFeeBackfill1795852800000` (Core) — data-writing, effectively irreversible

- `up()` takes `LOCK TABLE services IN SHARE ROW EXCLUSIVE MODE`, then runs one CTE that **UPDATEs `services.has_fee`**

for active Charter services and **INSERTs matching `audit_outbox` rows**. It is idempotent (skips rows already
  audited) and scoped to specific `service_code`s + "no fee / none" text, so on a hosted DB without those exact codes
  it changes 0 rows (safe).

- `down()` is intentionally a **no-op** (keeps corrected classifications). So this migration is **not reversible** —

treat it like a data correction: PM sign-off + verified backup before running, and record the `changed_services` /
  `audit_events` counts it returns as evidence.

- Depends on `S858ServiceHasFee` (the `has_fee` column) and the `audit_outbox` table already existing — ordering is

correct in `index.js`.

### `QueueTicketCancellation1795950000000` (Operations) — CHECK constraint rewrite

- Adds 4 nullable columns (cheap), then **drops and re-adds `queue_tickets_values_ck`** with the `CANCELLED` branch.

Re-adding a CHECK validates **every existing row** under an `ACCESS EXCLUSIVE` lock. On a small queue table this is
  instant; still, run it in the agreed maintenance window. Existing rows satisfy the new predicate (all new columns are
  NULL and status is not `CANCELLED`), so validation should pass.

- `down()` is destructive by design: it `DELETE`s all `CANCELLED` tickets and their `queue_ticket_services` rows before

dropping columns, and restores the pre-cancellation CHECK. Guarded by `assertColumnsEmptyBeforeDrop`.

### `QueueMultiServiceVisit1795900000000` (Operations) — new table + columns

- Guards against a pre-existing `queue_ticket_services` table (fails loudly if one exists outside migration history),

then adds `queue_tickets.visit_id`, two partial indexes, the `queue_ticket_services` table, its FK, value CHECK and
  two indexes. Purely additive; low risk. `down()` is guarded (`assertTablesEmptyBeforeDrop` + `assertColumnsEmptyBeforeDrop`).

- Note: Operations tables don't need explicit runtime `GRANT`s (that rule is Oversight-only), so none is required here.

### `OfficeScopedPermissionSwitches1795700000000` (Identity) — additive + data-loss-guarded down

- `up()` runs `sql/1795700000000-OfficeScopedPermissionSwitches.up.sql` (present and tracked) and adds a scope CHECK.

Additive, low risk. `down()` refuses to drop office-scope rows unless `CCMS_ALLOW_DATA_LOSS=<name>` is set.

---

## 5. Run order and dependencies

**Across services** (per `docs/database-migrations.md` §3): do one service at a time, in order
**Oversight → Identity → Core → Operations** (same as `db:sync`; Operations last because its code depends on
Identity's position field, and Operations carries the heaviest new work).

**Within Operations** the three new migrations are timestamp-ordered and dependency-correct — **do not reorder**:

1. `QueueDeviceToken1795478500000` creates `device_token_hash`;
2. `QueueMultiServiceVisit1795900000000` builds a partial index on `(queue_date, device_token_hash)` → **needs #1 first**;
3. `QueueTicketCancellation1795950000000` rewrites the ticket CHECK → runs last.

Timestamp coincidence (not a problem): Core's `S853OfficeBackdatePermission` and Operations' `QueueDeviceToken` share
the value `1795478500000`. They live in **different databases**, so there is no ordering conflict — no action needed.

---

## 6. Neon-specific mechanics (so a write doesn't hit the wrong target or a pooler)

From `docs/database-migrations.md` §1 and `packages/ccms-shared/src/migrations.js`:

- **Direct, unpooled admin endpoint only.** Set the migration connection in `DATABASE_ADMIN_URL` (falls back to

`DATABASE_URL`) to Neon's **direct** endpoint, *not* the `-pooler` alias. `-pooler` (transaction pooling) can't hold
  the session advisory lock and is **refused** for write commands. Runtime services may keep their pooled URLs.

- **Target guard.** `DB_TARGET=hosted` must be set explicitly for `migrate:run` / `migrate:revert` / `migrate:baseline`

on hosted, **and** `--confirm=<database name>` must match the connected database. A `*.neon.tech` host is always
  treated as hosted; `DB_TARGET=local` against it is rejected.

- **No sync on hosted.** `db:sync` / `synchronize: true` are refused on hosted (and under `NODE_ENV=production`). Keep

`DB_SYNCHRONIZE=false` in every Vercel project for all four services.

- Oversight migrations must run as the **schema owner**, never `ccms_logs_writer`.
- **Deploy hold.** The new app code reads the new columns — confirm Vercel's production branch / auto-deploy triggers

are held so code doesn't ship ahead of the schema (`docs/database-migrations.md` §3 Step 0).

---

## 7. Verification checklist (do in this order)

- [ ] **Commit the 3 Operations migrations + 5 wiring files** (§1), then run the safety suite against a disposable PG:

`sh       # from repo root, with a disposable Postgres 16:       export TEST_PG_URL=postgres://postgres:postgres@127.0.0.1:55432/postgres       npm run test:safety        # scripts/migrations.test.mjs (+ tt2) — proves migrate up/revert/up and db:sync parity       `

- [ ] Per service, read-only, against hosted (BE Dev 1, direct endpoint, `DB_TARGET=hosted`):

`sh       cd apps/<service> && npm run migrate:show            # applied [X] vs pending [ ]; flags unknown rows       npm run migrate:check-baseline                        # state A / B / C       `

- [ ] Take + verify a backup (Neon branch `pre-tt1-<service>-20261130` or `pg_dump --format=custom`) — AC5.
- [ ] Rehearse on the backup branch before production (`docs/database-migrations.md` §3 Step 4).
- [ ] Adopt baseline (`migrate:baseline -- --confirm=<db>`; `--accept-extra` only for reviewed state-B extras).
- [ ] `migrate:run -- --confirm=<db>`, then `migrate:show` → "Up to date."; `check-baseline` shows only reviewed extras.
- [ ] For `S858CharterFeeBackfill`: record `changed_services` / `audit_events` counts as evidence (§4).
- [ ] Restart/redeploy each service; re-check the pages that read the new schema (`/offices`, `/services`, `/queue`, queue cancellation).

---

## 8. What is NOT a problem (checked, so nobody re-chases these)

- **Registration.** Every migration file is imported and listed in its service `migrations/index.js` — no orphan files.
- **CI revert-order lists.** `scripts/migrations.test.mjs` and `scripts/tt2-migrations.test.mjs` already include the 5

new migrations in the correct newest-first revert order.

- **`db:sync` ↔ migration parity.** `apps/operations-service/src/lib/after-sync.js` applies the device-token index,

visit indexes, `queue_ticket_services` constraints/indexes, and the cancellation-aware `queue_tickets_values_ck` —
  identical to the migrations — so a freshly synced local DB matches a freshly migrated one.

- **SQL side-files.** `OfficeScopedPermissionSwitches` ships its `sql/…up.sql`; the other new migrations use inline SQL.
- **Guards.** New-column drops use `assertColumnsEmptyBeforeDrop`; new-table drops use `assertTablesEmptyBeforeDrop`;

object creation uses `assertMigrationObjects`; destructive reverts honor `CCMS_ALLOW_DATA_LOSS`.

> Reminder: the hosted "pending/applied" columns in §3 are inferred from the repo, not confirmed against Neon. Treat
> `migrate:show` / `check-baseline` output from the real databases as the authority and reconcile any difference here.