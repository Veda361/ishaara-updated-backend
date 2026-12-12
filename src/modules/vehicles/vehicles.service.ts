import { ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import {
  assertVehicleApprovedForOperation,
  prismaVehiclesRepository,
  type VehiclesRepository,
} from './vehicles.repository.js';
import type {
  ListVehiclesQuery,
  RegisterVehicleInput,
  SubmitVehicleDocumentInput,
  UpdateVehicleInput,
} from './vehicles.schema.js';
import type { VehicleAssignmentView, VehicleView } from './vehicles.types.js';

export class VehiclesService {
  constructor(private readonly repo: VehiclesRepository = prismaVehiclesRepository) {}

  private async assertCanAdministerVehicle(
    actorUserId: string,
    vehicle: VehicleView & { ownerUserId: string | null },
  ): Promise<void> {
    if (vehicle.agencyId) {
      const isManager = await this.repo.isAgencyManagerOrOwner(actorUserId, vehicle.agencyId);
      if (!isManager) {
        throw new ForbiddenError('You do not have permission to manage this agency vehicle');
      }
      return;
    }

    if (vehicle.ownerUserId !== actorUserId) {
      throw new ForbiddenError('You do not own this vehicle');
    }
  }

  async registerVehicle(params: {
    actorUserId: string;
    input: RegisterVehicleInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<VehicleView> {
    if (params.input.agencyId) {
      const authorized = await this.repo.isAgencyManagerOrOwner(
        params.actorUserId,
        params.input.agencyId,
      );
      if (!authorized) {
        throw new ForbiddenError('You are not authorized to register vehicles for this agency');
      }
      return this.repo.createVehicle({
        actorUserId: params.actorUserId,
        agencyId: params.input.agencyId,
        ownerDriverProfileId: null,
        input: params.input,
        ...(params.requestId ? { requestId: params.requestId } : {}),
        ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
      });
    }

    const driverProfileId = await this.repo.findDriverProfileIdByUserId(params.actorUserId);
    if (!driverProfileId) {
      throw new ForbiddenError(
        'Driver onboarding is required before registering an individual vehicle',
        'DRIVER_PROFILE_REQUIRED',
      );
    }

    return this.repo.createVehicle({
      actorUserId: params.actorUserId,
      agencyId: null,
      ownerDriverProfileId: driverProfileId,
      input: params.input,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });
  }

  async listVehicles(params: {
    actorUserId: string;
    query: ListVehiclesQuery;
  }): Promise<{ items: VehicleView[]; total: number }> {
    const listRepo = this.repo.listVehicles ?? prismaVehiclesRepository.listVehicles;
    if (!listRepo) {
      return { items: [], total: 0 };
    }
    const { verificationStatus, operationalStatus } = params.query;

    if (params.query.agencyId) {
      const member = await this.repo.isAgencyMember(params.actorUserId, params.query.agencyId);
      if (!member) {
        throw new ForbiddenError('You do not belong to this agency');
      }

      const isManager = await this.repo.isAgencyManagerOrOwner(
        params.actorUserId,
        params.query.agencyId,
      );
      if (isManager) {
        return listRepo({
          agencyId: params.query.agencyId,
          ...(verificationStatus ? { verificationStatus } : {}),
          ...(operationalStatus ? { operationalStatus } : {}),
          page: params.query.page,
          limit: params.query.limit,
        });
      }

      const driverProfileId = await this.repo.findDriverProfileIdByUserId(params.actorUserId);
      if (!driverProfileId) {
        return { items: [], total: 0 };
      }

      return listRepo({
        agencyId: params.query.agencyId,
        driverProfileId,
        assignedOnly: true,
        ...(verificationStatus ? { verificationStatus } : {}),
        ...(operationalStatus ? { operationalStatus } : {}),
        page: params.query.page,
        limit: params.query.limit,
      });
    }

    const driverProfileId = await this.repo.findDriverProfileIdByUserId(params.actorUserId);
    if (!driverProfileId) {
      throw new ForbiddenError(
        'Driver profile or authorized agencyId is required to list vehicles',
        'VEHICLE_LIST_ACCESS_DENIED',
      );
    }

    return listRepo({
      driverProfileId,
      ...(verificationStatus ? { verificationStatus } : {}),
      ...(operationalStatus ? { operationalStatus } : {}),
      page: params.query.page,
      limit: params.query.limit,
    });
  }

  async getVehicle(params: { actorUserId: string; vehicleId: string }): Promise<VehicleView> {
    const vehicle = await this.repo.findById(params.vehicleId);
    if (!vehicle) {
      throw new NotFoundError('Vehicle not found', 'VEHICLE_NOT_FOUND');
    }

    if (vehicle.agencyId) {
      const member = await this.repo.isAgencyMember(params.actorUserId, vehicle.agencyId);
      if (!member) {
        throw new ForbiddenError('You do not have access to this agency vehicle');
      }
    } else if (vehicle.ownerUserId !== params.actorUserId) {
      throw new ForbiddenError('You do not have access to this vehicle');
    }

    const { ownerUserId: _omit, ...view } = vehicle;
    return view;
  }

  async updateVehicle(params: {
    actorUserId: string;
    vehicleId: string;
    input: UpdateVehicleInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<VehicleView> {
    const vehicle = await this.repo.findById(params.vehicleId);
    if (!vehicle) {
      throw new NotFoundError('Vehicle not found', 'VEHICLE_NOT_FOUND');
    }

    await this.assertCanAdministerVehicle(params.actorUserId, vehicle);

    if (params.input.operationalStatus === 'ACTIVE') {
      assertVehicleApprovedForOperation(vehicle);
    }

    return this.repo.updateVehicle({
      vehicleId: vehicle.id,
      actorUserId: params.actorUserId,
      agencyId: vehicle.agencyId,
      input: params.input,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });
  }

  async assignDriver(params: {
    actorUserId: string;
    vehicleId: string;
    driverProfileId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<VehicleAssignmentView> {
    const vehicle = await this.repo.findById(params.vehicleId);
    if (!vehicle) {
      throw new NotFoundError('Vehicle not found', 'VEHICLE_NOT_FOUND');
    }

    await this.assertCanAdministerVehicle(params.actorUserId, vehicle);
    assertVehicleApprovedForOperation(vehicle);

    if (vehicle.agencyId) {
      const belongs = await this.repo.isDriverInAgency(params.driverProfileId, vehicle.agencyId);
      if (!belongs) {
        throw new ForbiddenError(
          'Target driver is not an active driver of this agency',
          'DRIVER_NOT_IN_AGENCY',
        );
      }
    } else if (vehicle.ownerDriverProfileId !== params.driverProfileId) {
      throw new ForbiddenError('Individual vehicles can only be assigned to their owner driver');
    }

    return this.repo.assignDriver({
      vehicleId: vehicle.id,
      driverProfileId: params.driverProfileId,
      agencyId: vehicle.agencyId,
      actorUserId: params.actorUserId,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });
  }

  async unassignDriver(params: {
    actorUserId: string;
    vehicleId: string;
    reason?: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<VehicleAssignmentView> {
    const vehicle = await this.repo.findById(params.vehicleId);
    if (!vehicle) {
      throw new NotFoundError('Vehicle not found', 'VEHICLE_NOT_FOUND');
    }

    await this.assertCanAdministerVehicle(params.actorUserId, vehicle);

    return this.repo.unassignDriver({
      vehicleId: vehicle.id,
      agencyId: vehicle.agencyId,
      actorUserId: params.actorUserId,
      ...(params.reason ? { reason: params.reason } : {}),
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });
  }

  async submitDocument(params: {
    actorUserId: string;
    vehicleId: string;
    input: SubmitVehicleDocumentInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<VehicleView> {
    const vehicle = await this.repo.findById(params.vehicleId);
    if (!vehicle) {
      throw new NotFoundError('Vehicle not found', 'VEHICLE_NOT_FOUND');
    }

    await this.assertCanAdministerVehicle(params.actorUserId, vehicle);

    const ready = await this.repo.isStorageObjectReadyForUser(
      params.actorUserId,
      params.input.storageObjectId,
    );
    if (!ready) {
      throw new ForbiddenError(
        'Storage object is invalid, not uploaded, already linked, or owned by another user',
        'INVALID_STORAGE_OBJECT',
      );
    }

    return this.repo.submitDocument({
      vehicleId: vehicle.id,
      agencyId: vehicle.agencyId,
      actorUserId: params.actorUserId,
      input: params.input,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });
  }
}

export const vehiclesService = new VehiclesService();
