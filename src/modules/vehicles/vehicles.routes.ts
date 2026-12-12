import { Router } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { VehiclesController } from './vehicles.controller.js';
import {
  assignVehicleDriverSchema,
  listVehiclesQuerySchema,
  registerVehicleSchema,
  submitVehicleDocumentSchema,
  unassignVehicleDriverSchema,
  updateVehicleSchema,
  vehicleIdParamsSchema,
} from './vehicles.schema.js';
import { type VehiclesService } from './vehicles.service.js';

export function createVehiclesRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    service?: VehiclesService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const controller = new VehiclesController(options.service);

  router.use(authenticate);

  router.post('/', validateRequest({ body: registerVehicleSchema }), controller.register);

  router.get('/', validateRequest({ query: listVehiclesQuerySchema }), controller.list);

  router.get('/:vehicleId', validateRequest({ params: vehicleIdParamsSchema }), controller.getById);

  router.patch(
    '/:vehicleId',
    validateRequest({ params: vehicleIdParamsSchema, body: updateVehicleSchema }),
    controller.update,
  );

  router.post(
    '/:vehicleId/assign-driver',
    validateRequest({ params: vehicleIdParamsSchema, body: assignVehicleDriverSchema }),
    controller.assignDriver,
  );

  router.post(
    '/:vehicleId/unassign-driver',
    validateRequest({ params: vehicleIdParamsSchema, body: unassignVehicleDriverSchema }),
    controller.unassignDriver,
  );

  router.post(
    '/:vehicleId/documents',
    validateRequest({ params: vehicleIdParamsSchema, body: submitVehicleDocumentSchema }),
    controller.submitDocument,
  );

  return router;
}
