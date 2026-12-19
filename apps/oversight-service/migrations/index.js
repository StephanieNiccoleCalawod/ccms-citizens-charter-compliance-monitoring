import { SeededComplaints1796700000000 } from './1796700000000-SeededComplaints.js';
import { readFileSync } from 'node:fs';
import { OversightBaseline1793491200000 } from './1793491200000-OversightBaseline.js';
import { Tt2AnalyticsTransactions1794355300000 } from './1794355300000-Tt2AnalyticsTransactions.js';
import { Tt1AnalyticsTombstones1794528400000 } from './1794528400000-Tt1AnalyticsTombstones.js';
import { Cc032Complaints1794600000000 } from './1794600000000-Cc032Complaints.js';
import { Cc029Reports1794700000000 } from './1794700000000-Cc029Reports.js';
import { Cc034ComplaintHandling1794800000000 } from './1794800000000-Cc034ComplaintHandling.js';
import { Cc040QueueWait1794900000000 } from './1794900000000-Cc040QueueWait.js';
import { Cc032RateLimitKeyName1794900100000 } from './1794900100000-Cc032RateLimitKeyName.js';
import { Cc055NotificationReads1795000000000 } from './1795000000000-Cc055NotificationReads.js';
import { ComplaintsDedupe1796000000000 } from './1796000000000-ComplaintsDedupe.js';
import { PersonalReports1796100000000 } from './1796100000000-PersonalReports.js';
import { SubmissionWindows1796200000000 } from './1796200000000-SubmissionWindows.js';
import { ReportsOfficeServiceScope1796300000000 } from './1796300000000-ReportsOfficeServiceScope.js';
import { PersonalReportsKind1796400000000 } from './1796400000000-PersonalReportsKind.js';
import { SubmissionWindowBoundaries1796500000000 } from './1796500000000-SubmissionWindowBoundaries.js';
import { DeleteDraftReports1796600000000 } from './1796600000000-DeleteDraftReports.js';
import { ReportsPrivateCopies1796800000000 } from './1796800000000-ReportsPrivateCopies.js';
import { ComplaintReferenceWiden1796900000000 } from './1796900000000-ComplaintReferenceWiden.js';
import { ComplaintEmails1797000000000 } from './1797000000000-ComplaintEmails.js';
import { ReportPreviews1797100000000 } from './1797100000000-ReportPreviews.js';
import { RemoveQueueWaitMinutes1797700000000 } from './1797700000000-RemoveQueueWaitMinutes.js';
import { NoticeEmails1797600000000 } from './1797600000000-NoticeEmails.js';

// Ordered migrations. Naming: <13-digit epoch ms>-<Name>.js exporting class <Name><timestamp>. Append only: never edit
// or reorder a migration that may have run on the hosted database; add a new one instead.
// A later migration that creates a table must also GRANT the exact runtime access it needs (default privileges are
// revoked for the runtime roles).
export const migrations = [OversightBaseline1793491200000, Tt2AnalyticsTransactions1794355300000, Tt1AnalyticsTombstones1794528400000, Cc032Complaints1794600000000, Cc029Reports1794700000000, Cc034ComplaintHandling1794800000000,
  Cc040QueueWait1794900000000, Cc032RateLimitKeyName1794900100000, Cc055NotificationReads1795000000000, ComplaintsDedupe1796000000000, PersonalReports1796100000000,
  SubmissionWindows1796200000000, ReportsOfficeServiceScope1796300000000, PersonalReportsKind1796400000000, SubmissionWindowBoundaries1796500000000,
  DeleteDraftReports1796600000000, SeededComplaints1796700000000, ReportsPrivateCopies1796800000000, ComplaintReferenceWiden1796900000000, ComplaintEmails1797000000000, ReportPreviews1797100000000, NoticeEmails1797600000000, RemoveQueueWaitMinutes1797700000000];

export const baseline = {
  name: 'OversightBaseline1793491200000',
  schema: JSON.parse(readFileSync(new URL('./baseline-schema.json', import.meta.url), 'utf8')),
};
