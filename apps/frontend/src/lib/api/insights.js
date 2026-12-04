// Insights (CC053 / CC054), through the gateway (/api/logs/* reaches Oversight) and Operations (/api/operations/*), with the signed-in token.
//   GET /api/logs/analytics/insights/overview?period=&office_id=   pulse, heatmap, sentences, charter check, about
//   GET /api/logs/analytics/insights/cell?office_id=&service_id=   weekly trend and late transactions of one heatmap cell
// Late-risk and forecast live in Operations and need one office; each call can fail on its own and the page shows "not available".
import { apiFetch } from '../auth/session.js';
import { toQuery } from './client.js';
import { periodParams } from '../ui/term-period.js';

export const INSIGHTS_API = '/api/logs/analytics/insights';
export const OPERATIONS_ANALYTICS_API = '/api/operations/analytics';

// UAT-04: an optional Service filter, scoped to the chosen office ("All services" sends none). The Dashboard's
// initial half-year request also supplies its resolved Manila from/to range, so it stays stable across a boundary.
export const getInsightsOverview = ({ period, date, from, to, officeId, serviceId } = {}, fetcher = apiFetch) =>
  fetcher(`${INSIGHTS_API}/overview${toQuery({ ...periodParams(period), date, from, to, office_id: officeId, service_id: serviceId })}`);
export const getInsightsCell = ({ officeId, serviceId, period, date, from, to } = {}, fetcher = apiFetch) =>
  fetcher(`${INSIGHTS_API}/cell${toQuery({ office_id: officeId, service_id: serviceId, ...periodParams(period), date, from, to })}`);
export const getOfficeLateRisk = (officeId, fetcher = apiFetch) => fetcher(`${OPERATIONS_ANALYTICS_API}/late-risk${toQuery({ officeId })}`);
export const getOfficeForecast = (officeId, fetcher = apiFetch) => fetcher(`${OPERATIONS_ANALYTICS_API}/forecast${toQuery({ officeId })}`);
export const retrainOfficeModels = (officeId, fetcher = apiFetch) =>
  Promise.allSettled([
    fetcher(`${OPERATIONS_ANALYTICS_API}/late-risk/retrain`, { method: 'POST', body: { officeId } }),
    fetcher(`${OPERATIONS_ANALYTICS_API}/forecast/retrain`, { method: 'POST', body: { officeId } }),
  ]);
