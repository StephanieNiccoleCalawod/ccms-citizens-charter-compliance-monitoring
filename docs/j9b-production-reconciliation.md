# J9(b) SMS reconciliation and FMS window

BE Dev 1 implementation on `be1/j9b-production-reconciliation`, based on BE Dev 2's `c2449efe` client.

## Release gate — December 5, 2026

Production is held. An authenticated read of the configured SMS provider at
`https://scms-requirements-service.onrender.com/api/v1/terms` at `2026-12-05T09:30:36.073Z`
returned revision `1796358260800`, watermark `2026-12-04T04:24:20.800Z`, and 11 records.
It still reports `2026-1S` ACTIVE, August 17–December 22, and `2026-2S` UPCOMING, January 20–May 30.
No `2026-2S` deletion is present. Unsupported codes, an undated upcoming term and overlapping legacy
records also prevent complete admission. The requested September–January correction is not established
by this live catalogue. Do not filter that response into a fabricated authoritative subset.

FMS's latest supplied message in the **Complete CCCMS reconciliation rehearsal** chat requires revised
evidence review, agreement on recovery scope/window, an approved complete refresh and renewed release.
That partner gate remains open. Earlier human-reported dates and example responses do not replace it.

## Migration and data preservation

The sole added numbered migration is `1796457600000-J9bSmsReconciliation.js`, registered last in Core's
existing migration list. It adds `term_dates.archived_at`, `sync_log.calendar_scope`, and four tables:
`sms_catalogue_state`, `sms_term_authority`, `sms_term_reconciliation_history`, `sms_term_removal_markers`.
The inclusive overlap exclusion remains enforced for unarchived terms and is deferrable within a transaction.

The importer reads the complete `fetchSmsCatalogue()` result. Both catalogue counters are required;
`revision` is a nonnegative safe integer and `watermark` is an instant. `count` and `total_count` must
match the complete list; pagination/continuation and incomplete responses are refused. Every term must
be understood before mutation. No provider sequence or per-term revision is invented.

Reconciliation uses the existing calendar advisory lock and one PostgreSQL transaction. Explicit
`DELETED` records with `deleted_at` are archived first. The complete original row is stored as JSON,
its historical ID and other fields remain, and a persistent marker prevents normal reimport. Live
dates/year are then updated with the original ID; absent records remain unchanged. The transaction
records the admitted revision, watermark, content hash, audit event and corrected SMS snapshots.
Older revisions/watermarks and different content under the same revision are refused. Repeats are
idempotent. Database overlap failure rolls back the entire operation, audit and queues included.

Schema downgrade is allowed only before authority/history/markers/archives exist. After admission it
refuses to erase them. Recovery after a real admission requires a reviewed data recovery operation;
do not drop archives or remove markers to force a reimport.

## FMS and queue behavior

`FMS_TERM_ID` remains the existing mapping, e.g. `sms:pupqc:term:2026-1S`. The resolver uses admitted
SMS authority joined to the matching, unarchived `term_dates` row. Missing, removed or mismatched
authority produces controlled 503 `FMS_TERM_UNVERIFIED`; there is no hardcoded date fallback and
`CAL_WINDOW_FROM`/`CAL_WINDOW_TO` do not override it. Migrate and admit a verified catalogue before
releasing this code to production, or FMS calendar reads will be unavailable.

FMS schema 3, declaration IDs, occurrence IDs and entity revisions are unchanged. Cursors bind to the
mapped term/window, requested range and calendar watermark. Old scope cursors must restart. Pending
messages have a separate stored scope hash, which is not added to the strict FMS wire payload.
Dispatch rechecks status and authority under the calendar lock, including after a lease was claimed.
Obsolete windows and removed SMS-term snapshots cannot be dispatched. Delivered records remain intact.
The dispatcher does not hold a synchronization-row lock across the external request, allowing the
existing SMS acknowledgment to complete while calendar reconciliation stays serialized.

Vercel Preview explicitly skips live SMS reconciliation and calendar dispatch. Current project metadata
also scopes database credentials, receiver URLs/tokens and the cron secret to production. Keep them
out of Preview. Local tests use the existing disposable PostgreSQL environment; no test migration was added.

## Authorized production sequence after blockers clear

1. Obtain corrected, complete live SMS authority and explicit partner/PM coordination for the new window.
2. Review the exact release SHA and successful existing Monorepo CI/Preview results.
3. Create a fresh pre-release production snapshot. Reverify restore into a separate branch; never finalize
   restoration over production as a backup test. The verified December 5 backup is
   `snap-shy-paper-a1ecgmuq`, restored to `br-lingering-scene-a1qgt3qt` with `finalize:false`.
4. Use the existing Core migration CLI with `DB_TARGET=hosted`, a direct production connection and
   `--confirm=ccms_core`. Verify `J9bSmsReconciliation1796457600000` in `typeorm_migrations`.
5. Run the actual reconciliation engine with the freshly fetched, validated catalogue, and verify the
   complete before-images, marker, dates, audit, queue changes and unchanged declaration fingerprint.
6. Release the tested commit through `codebase-for-deployment`; verify the Core deployment's READY
   status and SHA, health, cron and error logs. Do not deploy an empty authority state.
7. Coordinate the fresh full FMS pull and SMS snapshot acceptance; re-establish readiness/quiet checks,
   then obtain FMS/SMS acceptance and PM sign-off. Do not execute an FMS draft re-save before renewed release.

The existing production snapshot and verified restore are retained. No production migration, term
correction, partner refresh, retired-message replay or release-branch update was performed as part of
this held implementation.

## December 8 release update

SMS confirmed the original December 22 end date and January 20 second-semester start; FMS admitted its SMS catalogue at watermark 167 and confirmed PM sign-off, all three canonical term ranges, inter-semester gap exclusion, and HTTP 422 FMS_CALENDAR_OUT_OF_RANGE. The old synchronization ID must never be replayed. Retired aliases and undated placeholders are preserved in catalogue evidence, not active scheduling. Missing terms are not inferred to be deleted.

Fresh verified production backup: snap-snowy-flower-a1com7ll, restored to br-snowy-frog-a1mw8815 without replacing production. The exact-commit production build gate uses the existing server-only credentials in Vercel, fetches and validates the complete live SMS catalogue, runs the numbered migration CLI against the verified direct Core database, admits the catalogue and validates all three schema-3 snapshots before the build can become READY. It runs only when J9_RELEASE_COMMIT equals the reviewed production commit and never on Preview or CI. Remove the one-time approval variable after release. The dates and fingerprint in the gate are release assertions, not runtime coverage overrides. FMS operator-side calendarComplete and meeting-restoration confirmation remain separate closure requirements.
