import { readFileSync } from 'node:fs';
import { CoreBaseline1793491200000 } from './1793491200000-CoreBaseline.js';
import { Cc048OfficeSchedules1794300000000 } from './1794300000000-Cc048OfficeSchedules.js';
import { Cc058CalendarReasons1794441700000 } from './1794441700000-Cc058CalendarReasons.js';
import { Cc047AllowedClientTypes1794528000000 } from './1794528000000-Cc047AllowedClientTypes.js';
import { S853OfficeBackdatePermission1795478500000 } from './1795478500000-S853OfficeBackdatePermission.js';
import { S858ServiceHasFee1795478600000 } from './1795478600000-S858ServiceHasFee.js';

import { S864TermAcademicYear1795679000000 } from './1795679000000-S864TermAcademicYear.js';
import { S858CharterFeeBackfill1795852800000 } from './1795852800000-S858CharterFeeBackfill.js';

import { J9bSmsReconciliation1796457600000 } from './1796457600000-J9bSmsReconciliation.js';

// Ordered migrations. Naming: <13-digit epoch ms>-<Name>.js exporting class <Name><timestamp>. Append only: never edit
// or reorder a migration that may have run on the hosted database; add a new one instead.
export const migrations = [CoreBaseline1793491200000, Cc048OfficeSchedules1794300000000, Cc058CalendarReasons1794441700000,
  Cc047AllowedClientTypes1794528000000, S853OfficeBackdatePermission1795478500000, S858ServiceHasFee1795478600000, S864TermAcademicYear1795679000000,
  S858CharterFeeBackfill1795852800000, J9bSmsReconciliation1796457600000];

export const baseline = {
  allowedExtras: JSON.parse(readFileSync(new URL('./integration-schema.json', import.meta.url), 'utf8')),
  name: 'CoreBaseline1793491200000',
  schema: JSON.parse(readFileSync(new URL('./baseline-schema.json', import.meta.url), 'utf8')),
};
