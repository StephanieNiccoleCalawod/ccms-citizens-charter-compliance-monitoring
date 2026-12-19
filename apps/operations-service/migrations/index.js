import { NoticeEmails1797552000000 } from './1797552000000-NoticeEmails.js';
import { RemoveQueueModule1797400000000 } from './1797400000000-RemoveQueueModule.js';
import { TransactionWriteRequests1797400100000 } from './1797400100000-TransactionWriteRequests.js';
import { Def12ClientEmailChoice1796700300000 } from './1796700300000-Def12ClientEmailChoice.js';
import { Tt1SeedAppend1796700000000 } from './1796700000000-Tt1SeedAppend.js';
import { SeedEnrichment1796700100000 } from './1796700100000-SeedEnrichment.js';
import { SeededReceipts1796700200000 } from './1796700200000-SeededReceipts.js';
import { readFileSync } from 'node:fs';
import { OperationsBaseline1793491200000 } from './1793491200000-OperationsBaseline.js';
import { Cc050TransactionOutcome1794182400000 } from './1794182400000-Cc050TransactionOutcome.js';
import { Cc046StartedByPosition1794225600000 } from './1794225600000-Cc046StartedByPosition.js';
import { Cc046StarterName1794300100000 } from './1794300100000-Cc046StarterName.js';
import { Cc051OutsideHours1794300200000 } from './1794300200000-Cc051OutsideHours.js';
import { Cc038ForecastRuns1794300300000 } from './1794300300000-Cc038ForecastRuns.js';
import { Tt2AnalyticsOutbox1794355200000 } from './1794355200000-Tt2AnalyticsOutbox.js';
import { Cc043Registry1794441600000 } from './1794441600000-Cc043Registry.js';
import { Cc044RegistryAtStart1794528100000 } from './1794528100000-Cc044RegistryAtStart.js';
import { Cc049TransactionEmails1794528200000 } from './1794528200000-Cc049TransactionEmails.js';
import { Tt1SeedProvenance1794528300000 } from './1794528300000-Tt1SeedProvenance.js';
import { Cc052LateRisk1794531600000 } from './1794531600000-Cc052LateRisk.js';
import { Cc039QueueTickets1794900000000 } from './1794900000000-Cc039QueueTickets.js';
import { Cc040QueueTicketLink1794900100000 } from './1794900100000-Cc040QueueTicketLink.js';
import { Cc045TransactionReceipts1794900200000 } from './1794900200000-Cc045TransactionReceipts.js';
import { Cc057ServiceRatings1795000100000 } from './1795000100000-Cc057ServiceRatings.js';
import { S850TrainingExclusions1795478400000 } from './1795478400000-S850TrainingExclusions.js';
import { QueueDeviceToken1795478500000 } from './1795478500000-QueueDeviceToken.js';
import { QueueMultiServiceVisit1795900000000 } from './1795900000000-QueueMultiServiceVisit.js';
import { QueueTicketCancellation1795950000000 } from './1795950000000-QueueTicketCancellation.js';

// Ordered migrations. Naming: <13-digit epoch ms>-<Name>.js exporting class <Name><timestamp>. Append only: never edit
// or reorder a migration that may have run on the hosted database; add a new one instead.
export const migrations = [OperationsBaseline1793491200000, Cc050TransactionOutcome1794182400000, Cc046StartedByPosition1794225600000,
  Cc046StarterName1794300100000, Cc051OutsideHours1794300200000, Cc038ForecastRuns1794300300000, Tt2AnalyticsOutbox1794355200000,
  Cc043Registry1794441600000, Cc044RegistryAtStart1794528100000, Cc049TransactionEmails1794528200000, Tt1SeedProvenance1794528300000,
  Cc052LateRisk1794531600000, Cc039QueueTickets1794900000000,
  Cc040QueueTicketLink1794900100000, Cc045TransactionReceipts1794900200000, Cc057ServiceRatings1795000100000,
  S850TrainingExclusions1795478400000, QueueDeviceToken1795478500000, QueueMultiServiceVisit1795900000000,
  QueueTicketCancellation1795950000000, Tt1SeedAppend1796700000000, SeedEnrichment1796700100000, SeededReceipts1796700200000, Def12ClientEmailChoice1796700300000, RemoveQueueModule1797400000000, TransactionWriteRequests1797400100000,
  NoticeEmails1797552000000];

export const baseline = {
  allowedExtras: { ...JSON.parse(readFileSync(new URL('./integration-schema.json', import.meta.url), 'utf8')),
    ...JSON.parse(readFileSync(new URL('./sprint5-schema.json', import.meta.url), 'utf8')) },
  name: 'OperationsBaseline1793491200000',
  schema: JSON.parse(readFileSync(new URL('./baseline-schema.json', import.meta.url), 'utf8')),
};
