// The public services list as the public page reads it: no login, through the gateway (/api/catalogue/public/services).
// The API filters by `search` and, for Service-First Ticketing's office QR (/queue/take?office=<code>), by
// `office_code` - a reliable server-side filter, never echoed back in the response (the public DTO never carries
// an office id/code). Pages with page / page_size (at most 50), so the page asks for each page in turn
// (see loadAllServices in ../ui/public-catalogue.js) and narrows by classification and office itself.
import { publicFetch, toQuery } from './client.js';
import { PUBLIC_SERVICES_API } from './catalogue.js';
import { loadAllServices } from '../ui/public-catalogue.js';

/** One page of the public services that match `search` (and, optionally, `officeCode`) ({ items, page, page_size, total }). */
export const fetchPublicServicesPage = (search, page, pageSize, fetcher = publicFetch, officeCode) =>
  fetcher(`${PUBLIC_SERVICES_API}${toQuery({ search, office_code: officeCode, page, page_size: pageSize })}`);

/** Every public service that matches `search`, all pages. */
export const listAllPublicServices = (search, fetcher = publicFetch) =>
  loadAllServices((page, pageSize) => fetchPublicServicesPage(search, page, pageSize, fetcher));
