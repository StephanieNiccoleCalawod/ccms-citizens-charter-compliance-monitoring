// Rules for the staff complaints screens (CC034 / CC035), as pure functions.
import { ROLES } from 'ccms-shared/roles';
import { TEXT_LIMITS } from 'ccms-shared/text-limits';
import { formatDateTime } from './date-format.js';

export const REPLY_MAX = TEXT_LIMITS.complaintReply; // DEF-14: the server's own limit
export const STATUS_LABEL = Object.freeze({ RECEIVED: 'Received', ACKNOWLEDGED: 'Acknowledged', RESOLVED: 'Resolved' });
export const STATUS_FILTERS = Object.freeze([['', 'All'], ['RECEIVED', 'Received'], ['ACKNOWLEDGED', 'Acknowledged'], ['RESOLVED', 'Resolved']]);

/** Super Admin and Office Head acknowledge and resolve; the Executive and Office Staff only read (the server enforces the same). */
export const canHandleComplaints = (role) => role === ROLES.SUPER_ADMIN || role === ROLES.OFFICE_HEAD;
/** Only these two see the citizen's name and email (the server omits them for the others). */
export const seesContact = canHandleComplaints;

/**
 * DEF-11: the name or email as the server sent it. The Super Admin gets the full value, the Office Head a masked one (J*** D***), and the
 * Executive and Office Staff do not get the field at all: that is "Hidden", not "Not given". "Not given" is only for a present, empty field.
 * The screen never unmasks or rebuilds a value.
 */
export function contactValue(complaint, field) {
  if (!complaint || !Object.hasOwn(complaint, field)) return 'Hidden';
  const value = complaint[field];
  return value === null || value === undefined || String(value).trim() === '' ? 'Not given' : String(value);
}

// DEF-10 E: how each email to the citizen went (Super Admin and Office Head only).
export const DELIVERY_KINDS = Object.freeze([['received', 'Complaint received'], ['acknowledged', 'Acknowledged'], ['resolved', 'Resolved']]);
const DELIVERY_LABEL = Object.freeze({ SENT: 'Sent', PENDING: 'Waiting to send', FAILED: 'Could not send', NO_ADDRESS: 'No email given' });
export const COULD_NOT_EMAIL = 'The citizen could not be emailed.';
export const NO_ADDRESS = 'No email was given, so the citizen gets no status emails.';

/** The delivery lines to show, or null when the server sent none (Executive, Office Staff). */
export function deliveryView(delivery) {
  if (!delivery || typeof delivery !== 'object') return null;
  return {
    rows: DELIVERY_KINDS.map(([key, label]) => ({ key, label, state: delivery[key] ?? null, text: delivery[key] ? DELIVERY_LABEL[delivery[key]] ?? delivery[key] : 'Not sent yet' })),
    couldNotEmail: delivery.could_not_email === true,
    noAddress: delivery.no_address === true,
  };
}

/** What the detail screen offers for a complaint: forward only. */
export function complaintActions(complaint, role) {
  const handler = canHandleComplaints(role);
  return {
    acknowledge: handler && complaint?.status === 'RECEIVED',
    resolve: handler && complaint?.status === 'ACKNOWLEDGED',
  };
}

export function statusText(complaint) {
  const base = STATUS_LABEL[complaint?.status] ?? complaint?.status ?? '-';
  return complaint?.overdue ? `${base}, overdue` : base;
}
export const dueText = (complaint) => (complaint?.due_at ? formatDateTime(complaint.due_at) : 'Not available yet');

export function replyError(reply) {
  const text = String(reply ?? '').trim();
  if (!text) return 'Write the reply to resolve this complaint.';
  if (text.length > REPLY_MAX) return `The reply must be ${REPLY_MAX} characters or fewer.`;
  return '';
}

export function failureMessage(error) {
  if (error?.code === 'COMPLAINT_INVALID_STATE') return error.message || 'This complaint has already moved on. Reload to see its current status.';
  if (error?.status === 403) return 'You do not have permission to do this.';
  if (error?.status === 404) return 'This complaint could not be found.';
  return error?.message || 'Something went wrong. Please try again in a few minutes.';
}
