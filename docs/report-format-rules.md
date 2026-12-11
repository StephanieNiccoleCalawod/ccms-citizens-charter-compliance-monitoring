# Report format rules

The wire values are `summary`, `detailed` and `combined`, defined in `ccms-shared/report-formats`. An absent format on an older saved report means `summary`. The server rejects unrecognized values.

Set `REPORT_FORMAT_PREVIEWS=true` on Oversight to enable the staged format selector. It defaults to off. Super Admin and Office Head generate in their existing office scope. Office Staff generate their own transaction log. Report by Person keeps its existing workflow. Previously saved formats remain readable regardless of the switch.

## Saving and version history

The server issues an owner-bound, expiring token for each transaction report preview. Save and publish use the stored snapshot. Publishing an open draft checks its snapshot ID so another tab's update requires a fresh review. New office summaries and combined reports also freeze service rating counts and averages. An unavailable rating stays unavailable in that version. Historical summaries without a stored rating snapshot retain their existing ratings display.

Super Admin saves a private copy. Office Head can save and publish the official office report. Office Staff can save a draft and publish it during their office’s submission window. Office reports expose only aggregate figures to aggregate-only readers. Published staff reports use the existing recipient permissions.

Existing office version links open the selected stored report by ID. Missing format metadata means Summary. The retired correction endpoint continues to return 410. Personal reports keep their existing draft and published lifecycle. Print and Save as PDF include the complete snapshot even when the preview is on a later page. Summary uses portrait, while Detailed and Summary + Detailed use landscape. CSV, Excel and Word follow the selected format and the same access rules as the view. For readers with aggregate-only access, downloads contain only the service summary.

## Office accomplishment reports

The existing analytics KPI calculation remains authoritative. Manila dates are inclusive. A transaction contributes to Received when its start is in the period. A completed transaction contributes to completed outcomes and compliance when its end is in the period, even if it started earlier. A transaction started in the period but completed later contributes to Received, not that period's completed outcomes. Current pending counts include open and held transactions regardless of start date.

An auto-closed transaction started in the period is counted as late unless explicitly marked compliant. Cancelled transactions are excluded from compliance. A completed transaction with no compliance result is awaiting a result and is excluded from the rate. Early means compliant with a negative variance and is included in On time. The existing on-time rate is on-time divided by on-time plus late, including qualifying auto-closures. Early percentage uses the existing measured-completed denominator and does not include auto-closures. The displayed finished-early count and all other summary values must come from the saved KPI figures, not be recalculated with a new definition.

An office detailed snapshot must include the union of transactions started in the period, completed in the period, and currently open or held. Each transaction appears once, with flags identifying which period-based counts it contributes to; the flags must reconcile with the saved KPI values. Group by office and service where applicable. Keep the existing service rating source and response count separate from the transaction compliance calculations.

## Staff transaction reports

The existing staff log is a distinct report: its server restricts records to the signed-in person's own office and transactions started or ended by that person. It excludes sample transactions, has a maximum date range and row limit, and its totals use its own attribution rules. Do not substitute campus-wide office KPIs for these totals, relax those restrictions, or infer staff permissions from office-report access. Its existing default output includes a totals block and transaction table and must remain compatible when no format was stored.

## Data availability and snapshots

The oversight analytics projection contains tracking number, service and office IDs, start and end times, status, outcome, stored compliance, variance and working duration. It does **not** store a Charter deadline instant. Operations calculates deadlines using Core working calendars and hold time, but that does not establish a historical deadline value in the analytics projection. The Detailed Transaction Records table therefore has no Charter deadline column (removed Dec 2026) on screen, in print or in any download; do not estimate it from elapsed or variance. Historical missing outcomes, compliance, duration and service names likewise remain unavailable.

Never snapshot client names, email addresses or other unnecessary personal data. Authorized detail access must be enforced on the server for every preview, saved report and export; existing permission to view an aggregate report alone does not grant access to transaction references. Saved and published versions must retain their own selected format and frozen data. Preview storage must support large reports without putting all transaction data into a URL or trusting client-supplied snapshots. Pagination and export must cover every record in the frozen snapshot.
