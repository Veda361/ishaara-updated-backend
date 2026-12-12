import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendCreated, sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type {
  AssignVehicleDriverInput,
  ListVehiclesQuery,
  RegisterVehicleInput,
  SubmitVehicleDocumentInput,
  UnassignVehicleDriverInput,
  UpdateVehicleInput,
} from './vehicles.schema.js';
import { vehiclesService, type VehiclesService } from './vehicles.service.js';

export class VehiclesController {
  constructor(private readonly service: VehiclesService = vehiclesService) {}

  register = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as RegisterVehicleInput;
    const vehicle = await this.service.registerVehicle({
      actorUserId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, vehicle, 'Vehicle registered successfully');
  };

  list = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const validated = res.locals['validated'] as { query?: ListVehiclesQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const { items, total } = await this.service.listVehicles({
      actorUserId: req.auth.user.id,
      query,
    });
    sendPaginated(
      res,
      items,
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      'Vehicles retrieved successfully',
    );
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const vehicleId = getRequiredParam(req, 'vehicleId');
    const vehicle = await this.service.getVehicle({
      actorUserId: req.auth.user.id,
      vehicleId,
    });
    sendSuccess(res, vehicle, 'Vehicle details retrieved');
  };

  update = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const vehicleId = getRequiredParam(req, 'vehicleId');
    const input = req.body as UpdateVehicleInput;
    const updated = await this.service.updateVehicle({
      actorUserId: req.auth.user.id,
      vehicleId,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Vehicle updated successfully');
  };

  assignDriver = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const vehicleId = getRequiredParam(req, 'vehicleId');
    const { driverProfileId } = req.body as AssignVehicleDriverInput;
    const assignment = await this.service.assignDriver({
      actorUserId: req.auth.user.id,
      vehicleId,
      driverProfileId,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, assignment, 'Driver assigned to vehicle');
  };

  unassignDriver = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const vehicleId = getRequiredParam(req, 'vehicleId');
    const { reason } = (req.body ?? {}) as UnassignVehicleDriverInput;
    const assignment = await this.service.unassignDriver({
      actorUserId: req.auth.user.id,
      vehicleId,
      ...(reason ? { reason } : {}),
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, assignment, 'Driver unassigned from vehicle');
  };

  submitDocument = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const vehicleId = getRequiredParam(req, 'vehicleId');
    const input = req.body as SubmitVehicleDocumentInput;
    const updated = await this.service.submitDocument({
      actorUserId: req.auth.user.id,
      vehicleId,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, updated, 'Vehicle document submitted');
  };
}
