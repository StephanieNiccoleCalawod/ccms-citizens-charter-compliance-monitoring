import { Errors, isUuid, json, requireServiceKey, route } from 'ccms-shared';
import { getDb } from '../../../../../lib/data-source.js';
import { getServiceRouting } from '../../../../../lib/catalogue/services.js';

export const dynamic = 'force-dynamic';

// GET /internal/services/:id — service-to-service only (x-service-key); the gateway never forwards /api/internal.
// Service-First Ticketing (public queue tickets): resolves which office a service belongs to, and whether the
// service and its office are active, without the staff catalogue detail (standards, fees, processing steps).
export const GET = route(async (request, { params }) => {
  requireServiceKey(request);
  if (!isUuid(params.id)) throw Errors.notFound('Service not found', 'SERVICE_NOT_FOUND');
  return json(await getServiceRouting(await getDb(), params.id));
});
