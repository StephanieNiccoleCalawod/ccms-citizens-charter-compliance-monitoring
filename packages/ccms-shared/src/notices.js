// REV-06: email for every notification. The ten notice types are named once, here, so Identity (the setting), Operations and
// Oversight (the senders) all use the same names. The bell keeps its own contract; where the bell uses another name (Operations
// calls the 80% warning DEADLINE) the sending service maps it to the name below before it sends or reads the setting.
export const NOTICE_TYPES = Object.freeze({
  OVERDUE: 'OVERDUE',
  TIME_80: 'TIME_80',
  HIGH_RISK: 'HIGH_RISK',
  MANY_HIGH_RISK: 'MANY_HIGH_RISK',
  COMPLAINT_RESOLVED: 'COMPLAINT_RESOLVED',
  ACCESS_DECISION: 'ACCESS_DECISION',
  COMPLAINT_ACKNOWLEDGED: 'COMPLAINT_ACKNOWLEDGED',
  STAFF_REPORT: 'STAFF_REPORT',
  CALENDAR_CHANGE: 'CALENDAR_CHANGE',
  BUSY_DAY: 'BUSY_DAY',
});

export const NOTICE_TYPE_LIST = Object.freeze(Object.values(NOTICE_TYPES));

/** Sent by Operations (BE 1). */
export const OPERATIONS_NOTICE_TYPES = Object.freeze([NOTICE_TYPES.OVERDUE, NOTICE_TYPES.TIME_80, NOTICE_TYPES.HIGH_RISK, NOTICE_TYPES.MANY_HIGH_RISK]);
/** Sent by Oversight (BE 2). */
export const OVERSIGHT_NOTICE_TYPES = Object.freeze([
  NOTICE_TYPES.COMPLAINT_RESOLVED,
  NOTICE_TYPES.ACCESS_DECISION,
  NOTICE_TYPES.COMPLAINT_ACKNOWLEDGED,
  NOTICE_TYPES.STAFF_REPORT,
  NOTICE_TYPES.CALENDAR_CHANGE,
  NOTICE_TYPES.BUSY_DAY,
]);

// What a sending service records for each (recipient, notice key). One row per pair, so a notice is emailed once.
export const NOTICE_EMAIL_STATUS = Object.freeze({
  PENDING: 'PENDING',
  SENT: 'SENT',
  FAILED: 'FAILED',
  SKIPPED_OFF: 'SKIPPED_OFF',
  NO_EMAIL: 'NO_EMAIL',
});
export const NOTICE_EMAIL_STATUS_LIST = Object.freeze(Object.values(NOTICE_EMAIL_STATUS));

// Same shape as the bell keys: "<kind>:<id>[:<more>]".
export const NOTICE_KEY_PATTERN = /^[a-z_]+:[0-9A-Za-z:_.-]{1,150}$/;

export const isNoticeType = (value) => typeof value === 'string' && NOTICE_TYPE_LIST.includes(value);
export const isNoticeKey = (value) => typeof value === 'string' && NOTICE_KEY_PATTERN.test(value);

/** Every type on (the default: a person who never opened the setting gets every email). */
export const allNoticeEmailsOn = () => Object.fromEntries(NOTICE_TYPE_LIST.map((type) => [type, true]));

/**
 * The per-type map Identity answers with: on unless a stored row says exactly `false`. A missing row, an unknown type or any other
 * value never turns an email off, and never adds a key.
 */
export function emailEnabledMap(rows = []) {
  const map = allNoticeEmailsOn();
  for (const row of rows ?? []) {
    if (isNoticeType(row?.noticeType) && row.emailEnabled === false) map[row.noticeType] = false;
  }
  return map;
}
