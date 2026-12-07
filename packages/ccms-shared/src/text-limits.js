// DEF-14: the real limit of every longer text field, in ONE place. The services check these numbers and the database columns are sized to
// match; the front end imports the same constant (ccms-shared/text-limits) for its character counter, so the counter can never say a
// different number from the server. A change here is a change in every service and in the screen at once.
export const TEXT_LIMITS = Object.freeze({
  complaintDescription: 2000,
  complaintReply: 2000,
  complaintName: 200,
  complaintEmail: 254,
  complaintTrackingNo: 60,
  accessRequestReason: 500,
  // Operations (BE Dev 1 switches its own constants over to these):
  transactionReason: 500, // hold, cancel and backdate reasons
  disapprovalReason: 1000,
  registryNote: 200,
});
