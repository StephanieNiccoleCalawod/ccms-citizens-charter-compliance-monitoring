// DEF-08 Tier 1: the "Are you sure?" step for actions that were missing one. Each entry is the argument for notify.confirm
// (the caller adds onConfirm). The other Tier 1 actions (hold, cancel, complete, resolve, deactivate, deletes, password
// reset, permissions, access, Clerk links, uploading a personal report) already ask in their own dialogs.

import { outsideHoursMessage } from './working-time.js';

export const CONFIRM = Object.freeze({
  addTransaction: (past = false) => (past
    ? { title: 'Record past transaction?', message: 'It is saved with the start time you entered.', confirmLabel: 'Record past transaction' }
    : { title: 'Add transaction?', message: 'The time count starts when the transaction is added.', confirmLabel: 'Add transaction' }),
  // DEF-08 (PM, 12/10): outside working hours, this one dialog replaces "Add transaction?", so the user is asked once.
  addOutsideHours: (reason) => ({
    title: 'Add transaction outside working hours?',
    message: outsideHoursMessage(reason).replace(/ Add anyway\?$/, ''),
    confirmLabel: 'Add anyway',
  }),
  resume: () => ({ title: 'Resume transaction?', message: 'The time count starts again from now.', confirmLabel: 'Resume' }),
  publish: () => ({ title: 'Publish report?', message: 'A published report cannot be edited. A correction needs a new version.', confirmLabel: 'Publish' }),
  reactivateAccount: (name) => ({ title: 'Reactivate account?', message: `${name || 'This person'} will be able to sign in again.`, confirmLabel: 'Reactivate' }),
  reactivateOffice: (name) => ({ title: 'Reactivate office?', message: `${name || 'This office'} will be offered again for transactions and tickets.`, confirmLabel: 'Reactivate' }),
  reactivateCounter: (label) => ({ title: 'Reactivate counter?', message: `"${label || 'This counter'}" will be offered again when adding transactions.`, confirmLabel: 'Reactivate' }),
});
