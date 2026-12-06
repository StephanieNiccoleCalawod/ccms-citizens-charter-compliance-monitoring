// Notification bell (CC055), through the gateway. Two feeds, joined on the screen; one failing does not hide the other.
//   GET  /api/logs/analytics/notifications          complaint and calendar notices + this user's read keys   (Oversight)
//   GET  /api/operations/notifications    overdue, near-deadline and high-risk notices            (Operations)
//   POST /api/logs/analytics/notifications/read     { keys: [...] }
//   POST /api/logs/analytics/notifications/delete   { keys: [...] }   (this user no longer sees them; also hides Operations notices)
//   GET  /api/logs/analytics/notifications/realtime { enabled, token_request, channels }   the push connection (Ably); { enabled: false } when it is off
import { apiFetch } from '../auth/session.js';

export const OVERSIGHT_NOTIFICATIONS_API = '/api/logs/analytics/notifications';
export const OPERATIONS_NOTIFICATIONS_API = '/api/operations/notifications';
export const REALTIME_NOTIFICATIONS_API = `${OVERSIGHT_NOTIFICATIONS_API}/realtime`;

export async function getNotificationFeeds(fetcher = apiFetch) {
  const [oversight, operations] = await Promise.allSettled([fetcher(OVERSIGHT_NOTIFICATIONS_API, { background: true }), fetcher(OPERATIONS_NOTIFICATIONS_API, { background: true })]);
  return { oversight, operations };
}
export const deleteNotifications = (keys, fetcher = apiFetch) => fetcher(`${OVERSIGHT_NOTIFICATIONS_API}/delete`, { method: 'POST', body: { keys } });
export const markNotificationsRead = (keys, fetcher = apiFetch) => fetcher(`${OVERSIGHT_NOTIFICATIONS_API}/read`, { method: 'POST', body: { keys } });
export const getRealtimeSetup = (fetcher = apiFetch) => fetcher(REALTIME_NOTIFICATIONS_API, { background: true });
