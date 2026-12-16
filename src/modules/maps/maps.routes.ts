import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { createMapsRateLimiter } from '../../middleware/rate-limit.js';
import { validateRequest } from '../../middleware/validation.js';
import { MapsController } from './maps.controller.js';
import {
  geocodeSchema,
  placeDetailsSchema,
  placesAutocompleteSchema,
  reverseGeocodeSchema,
  routePreviewSchema,
} from './maps.schema.js';
import type { MapsService } from './maps.service.js';

export function createMapsRouter(
  options: {
    authMiddleware?: RequestHandler;
    service?: MapsService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const controller = new MapsController(options.service);
  const limiter = createMapsRateLimiter();

  router.use(authenticate, limiter);

  router.post(
    '/places/autocomplete',
    validateRequest({ body: placesAutocompleteSchema }),
    controller.autocompletePlaces,
  );
  router.post(
    '/places/details',
    validateRequest({ body: placeDetailsSchema }),
    controller.getPlaceDetails,
  );
  router.post('/geocode', validateRequest({ body: geocodeSchema }), controller.geocode);
  router.post(
    '/reverse-geocode',
    validateRequest({ body: reverseGeocodeSchema }),
    controller.reverseGeocode,
  );
  router.post(
    '/routes/preview',
    validateRequest({ body: routePreviewSchema }),
    controller.previewRoute,
  );

  return router;
}
