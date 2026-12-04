# Demo receipt enrichment — BE Dev 1

December 4, 2026. Source: CCMS-Dev-Handover-12042026.zip, including the receipt instructions.

The existing append implementation and the already-executed 220-row Batch 2 are retained. Do not repeat import/append,
ratings, complaints, D5 names, backfill or account changes as part of receipt enrichment. Source-of-Truth folders and
Citizen's Charter data are unchanged. The only frontend changes concern the requested proof-of-payment rule.

## Mandatory proof of payment

Completion uses the shared Core fee lookup, on the same Manila date as upload. An explicit `has_fee=true` requires an
ACTIVE receipt; missing, PENDING or DELETED receipts give 409 `RECEIPT_REQUIRED` with no lifecycle, rating, audit or analytics
write. Core failure gives 503 `SERVICE_FEE_UNAVAILABLE`. Old Core without the field remains compatible. Already-completed
rows are grandfathered. Start, Hold, Cancel and seed insertion do not call this guard. All live completion writes currently
use `completeTransaction`; queue/visit code contains no independent completion writer.

Receipt deletion locks the same transaction row as completion. A completed fee-based transaction gives 409
`RECEIPT_LOCKED`, for every role; an open transaction's receipt can still be deleted. The existing Executive restrictions
remain. The screen blocks Complete with a link to proof of payment, refreshes that state after upload/delete and hides
Delete for completed transactions. Server refusals have readable messages.

RTM/Test Case note: add fee-based completion-without-ACTIVE-proof refusal; successful completion after upload;
PENDING/DELETED/no-fee/old-Core/Core-failure cases; completion/delete concurrency; and completed-proof deletion refusal
for Staff, Head and Super Admin. New errors: `RECEIPT_REQUIRED`, `RECEIPT_LOCKED`. Do not edit Source-of-Truth documents.

## Read-only hosted inventory

Operations demo: project `morning-wind-47114114`, branch `br-autumn-heart-b3rh3v8j`, database `ccms_operations`.
This production-named branch was previously explicitly identified as the hosted demo; this receipt change makes no hosted writes.

| Source transaction run | Completed | Fee completed needing images | Open fee rows |
|---|---:|---:|---:|
| Batch 1 `b38494d5-37e1-4bda-8a04-50290563bc2c` | 1,003 | 463 | 3 |
| Batch 2 `e6c520af-0cb0-43ab-9a62-58cac4f17453` | 220 | 102 | 0 |

18 fee services occur in the completed seeded rows. All match the seed-file fee interpretation plus the approved Core
overrides, and all exist in the supplied fee-amount mapping. The hosted catalogue has 20 active fee services, matching the
handover. It also retains inactive legacy `PUP-ACAD-AOTSO-001`, absent from those seed files/mapping and with no owned seeded
rows; generate nothing for it. `PUP-REG-CRD-005` remains no-fee. No catalogue edits are needed.

565 eligible images exceed the handover's rough 350–450 estimate; actual rows govern. All 565 currently lack a live receipt.
Across seeded and non-seeded history, 568 completed fee transactions lack ACTIVE proof (565 seeded, three non-seeded).
Those three non-seeded rows stay grandfathered and outside the importer. Three existing open seeded fee rows will require
proof before live completion once Job A ships.

One existing receipt is attached to a completed seeded `PUP-ADMIN-MED-001` transaction whose catalogue says no fee.
It is unowned by the new receipt ledger. Preserve it and report the exception; receipt seeding adds no no-fee/open receipt.
Any later transaction removal encountering an unowned receipt stops for review rather than deleting it.

The PM approved Accounting clearance (`PUP-ACCT-CLR-001`) mock amounts ₱100/₱150/₱200 in this chat on December 4, 2026.
This covers 25 eligible receipts (20 Batch 1, five Batch 2). No amount mapping or Charter fee is changed.

## Operator sequence and gates

1. Review/test Job A. Before applying the new Operations migration or deploying hosted code, verify fresh backups of
   Operations and Oversight, retain previous backups and obtain approval for that concrete rollout. Migration
   `1796700200000-SeededReceipts` adds receipt provenance and mode `RECEIPTS`; earlier migrations are unchanged.
   Rehearse migrations on a disposable database. Never schema-sync the hosted demo.
2. Export needs independently for each source batch. The PM receives `needs-batch1.csv` and `needs-batch2.csv`; both batches
   already exist, so both exports are available now. They contain transaction/tracking/staff IDs and service/office labels,
   with no client names or emails. No external message is sent automatically.
3. The PM supplies `batch1/` and `batch2/`, each with `manifest.csv` and `images/<tracking_no>.png`. The supplied generator
   is a fallback only; this implementation never runs it automatically. The six approved samples are not batch manifests.
4. Run the actual manifest dry run. Review counts by office/service, expected image count, real bytes, skipped/PENDING
   receipts, baseline and plan digest. The importer refuses missing/extra images, unsafe names, invalid PNG signatures,
   oversized files, invalid receipt metadata, incomplete coverage, OR clashes, unclassified/no-fee/open/unowned/wrong-batch
   targets, and changed source rows. Wait for PM approval of this exact output.
5. Reverify backups within 24 hours, operator status and unchanged baseline. Supply the exact plan digest/approval and write
   only the demo. Then verify full receipt coverage, private image reads and unchanged transaction hashes. Review each batch
   separately. Do not treat the inventory-only preflight as an approved manifest dry run.

Run from `apps/operations-service` with securely supplied environment:

```text
node scripts/seed-receipts.js --source-run=<batch UUID> --as-of=2026-12-04 --export-needs=<new CSV path>
node scripts/seed-receipts.js --source-run=<batch UUID> --as-of=2026-12-04 --receipts-dir=<batch folder> --dry-run
```

The default is read-only. `--export-needs` creates a new local CSV and refuses to overwrite one. Dry-run database reads use
one REPEATABLE READ READ ONLY snapshot and no schema changes. Output contains only aggregates and hashes.

After approval, repeat the manifest command with `--write`, `--operator=<active Super Admin UUID>`, `--confirm=ccms_operations`,
`--baseline=<reviewed source digest>`, `--expected-digest=<reviewed plan digest>` and `--pm-approval=<reference>`.
Set `SEED_APPROVED_PLAN_DIGEST` to that same digest. The existing `checkTargets()` enforces `SEED_TARGET=demo`, database/host
allowlists, confirmation, and `SEED_BACKUP_OPERATIONS_REF`, `SEED_BACKUP_OVERSIGHT_REF`, `SEED_BACKUP_VERIFIED_AT` within 24 h.
Identity verifies the active Super Admin. Use the same private Blob store the hosted app reads: `RECEIPT_STORAGE=vercel-blob`
and its connected `BLOB_STORE_ID` or `BLOB_READ_WRITE_TOKEN`. Remote writes reject memory/filesystem storage.

## Provenance, idempotency and failure recovery

Each nonempty enrichment creates a `seed_runs` row (mode `RECEIPTS`, `target_run_id` = source transaction run), plus
`seeded_receipts`. Reservations are PENDING and durably owned before objects are written. The storage key is generated
`receipts/<transaction_id>/<attachment_id>`. Only after a successful private object write does the row become ACTIVE,
with the exact size/hash/manifest fields, starter account as uploader and historical timestamps within the transaction.
Transaction rows are never updated. One aggregate audit contains counts/bytes/run/operator/backup/approval references;
no OR numbers, per-receipt audit flood, email or notification is produced.

Replanning skips existing PENDING/ACTIVE receipts. With no missing rows, execution creates no run/audit and no duplicate.
A stale original digest is rejected; replan before a retry. PENDING counts are explicitly reported and do not claim ACTIVE
coverage. Storage failures create no ACTIVE receipt; failed reservations become DELETED. Normal receipt storage cleanup
retries missing object deletion and stale PENDING rows. Interrupted runs retain provenance and a PENDING run status;
inspect/clean up, then make a fresh dry run and obtain approval for the remaining images. Partial runs report partial counts.

Transaction removal uses two phases for proven seeded receipts. It first hides them as DELETED and durably marks removal
intent, then purges their objects. Only after successful object purging does the ordinary seed writer delete receipt rows
before transactions. Purge failure retains the transactions, receipt provenance and retry state; repeat the same authorized
`--remove-run=<transaction batch UUID>` to finish. Other transaction batches and their receipts remain. `--remove` targets all
owned transaction batches; it stops on any unowned receipt. An implicit replacement import refuses receipts until an explicit
reviewed removal completes. Receipt/transaction removal remains a separately authorized destructive operation, never a test
against the hosted demo. Complaint/rating enrichment workflows remain separate.

## Verification limits

The hosted evidence is read-only inventory/export and row hashes. No receipt migration, upload, seed, deployment or removal
has run there. Real image byte totals, hosted Blob reads, UI interaction and final 100% ACTIVE coverage await the PM batch
folders and approved execution. Do not claim these checks from local fixtures. Existing backups are retained; fresh verified
backups are required immediately before the approved hosted rollout/write.
