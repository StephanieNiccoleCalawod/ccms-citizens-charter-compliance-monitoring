import { officeChannel, publishRefresh } from 'ccms-shared/realtime';

/**
 * After a transaction is started, held, resumed, completed or cancelled: the bells of that office ask Operations again (overdue, near-deadline
 * and high-risk notices come from the open transactions). It sends no data, never throws and never fails the request. Notices that appear only
 * because time passes (a deadline getting close) have no event, so the bell's slow poll still covers them.
 */
export const notifyTransactionChanged = (transaction, user) =>
  publishRefresh({ channels: [officeChannel(transaction?.office_id ?? user?.officeId)], feeds: ['operations'] });
