import { createHash } from 'node:crypto';
import { prisma } from '../../config/database.js';
import {
  AgencyRole,
  DocumentOwnerType,
  StorageUploadStatus,
  VehicleOperationalStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import type {
  RegisterVehicleInput,
  SubmitVehicleDocumentInput,
  UpdateVehicleInput,
} from './vehicles.schema.js';
import type { VehicleAssignmentView, VehicleView } from './vehicles.types.js';

export interface VehiclesRepository {
  isAgencyManagerOrOwner(userId: string, agencyId: string): Promise<boolean>;
  isAgencyMember(userId: string, agencyId: string): Promise<boolean>;
  findDriverProfileIdByUserId(userId: string): Promise<string | null>;
  isDriverInAgency(driverProfileId: string, agencyId: string): Promise<boolean>;
  findById(vehicleId: string): Promise<(VehicleView & { ownerUserId: string | null }) | null>;
  listVehicles?: (params: {
    agencyId?: string;
    driverProfileId?: string;
    assignedOnly?: boolean;
    verificationStatus?: WorkflowVerificationStatus;
    operationalStatus?: VehicleOperationalStatus;
    page: number;
    limit: number;
  }) => Promise<{ items: VehicleView[]; total: number }>;
  createVehicle(params: {
    actorUserId: string;
    agencyId: string | null;
    ownerDriverProfileId: string | null;
    input: RegisterVehicleInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<VehicleView>;
  updateVehicle(params: {
    vehicleId: string;
    actorUserId: string;
    agencyId: string | null;
    input: UpdateVehicleInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<VehicleView>;
  assignDriver(params: {
    vehicleId: string;
    driverProfileId: string;
    agencyId: string | null;
    actorUserId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<VehicleAssignmentView>;
  unassignDriver(params: {
    vehicleId: string;
    agencyId: string | null;
    actorUserId: string;
    reason?: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<VehicleAssignmentView>;
  isStorageObjectReadyForUser(userId: string, storageObjectId: string): Promise<boolean>;
  submitDocument(params: {
    vehicleId: string;
    agencyId: string | null;
    actorUserId: string;
    input: SubmitVehicleDocumentInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<VehicleView>;
}

const vehicleInclude = {
  ownerDriverProfile: { select: { userId: true } },
  assignments: {
    where: { isActive: true },
    take: 1,
    orderBy: { assignedAt: 'desc' as const },
  },
  documents: {
    orderBy: { createdAt: 'desc' as const },
    select: {
      id: true,
      documentType: true,
      storageObjectId: true,
      expiresAt: true,
      status: true,
      rejectionReason: true,
      createdAt: true,
    },
  },
} as const;

function mapVehicleRow(row: {
  id: string;
  agencyId: string | null;
  ownerDriverProfileId: string | null;
  registrationNumber: string;
  category: VehicleView['category'];
  manufacturer: string;
  model: string;
  manufacturingYear: number;
  seatingCapacity: number;
  fuelType: VehicleView['fuelType'];
  verificationStatus: VehicleView['verificationStatus'];
  operationalStatus: VehicleView['operationalStatus'];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  ownerDriverProfile: { userId: string } | null;
  assignments: VehicleAssignmentView[];
  documents: VehicleView['documents'];
}): VehicleView & { ownerUserId: string | null } {
  return {
    id: row.id,
    agencyId: row.agencyId,
    ownerDriverProfileId: row.ownerDriverProfileId,
    registrationNumber: row.registrationNumber,
    category: row.category,
    manufacturer: row.manufacturer,
    model: row.model,
    manufacturingYear: row.manufacturingYear,
    seatingCapacity: row.seatingCapacity,
    fuelType: row.fuelType,
    verificationStatus: row.verificationStatus,
    operationalStatus: row.operationalStatus,
    isActive: row.isActive,
    activeAssignment: row.assignments[0] ?? null,
    documents: row.documents,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ownerUserId: row.ownerDriverProfile?.userId ?? null,
  };
}

export const prismaVehiclesRepository: VehiclesRepository = {
  async isAgencyManagerOrOwner(userId: string, agencyId: string): Promise<boolean> {
    const member = await prisma.agencyMembership.findFirst({
      where: {
        agencyId,
        userId,
        isActive: true,
        role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
      },
      select: { id: true },
    });
    return member !== null;
  },

  async isAgencyMember(userId: string, agencyId: string): Promise<boolean> {
    const member = await prisma.agencyMembership.findFirst({
      where: { agencyId, userId, isActive: true },
      select: { id: true },
    });
    return member !== null;
  },

  async findDriverProfileIdByUserId(userId: string): Promise<string | null> {
    const driver = await prisma.driverProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    return driver?.id ?? null;
  },

  async isDriverInAgency(driverProfileId: string, agencyId: string): Promise<boolean> {
    const assoc = await prisma.agencyDriver.findFirst({
      where: { agencyId, driverProfileId, isActive: true },
      select: { id: true },
    });
    return assoc !== null;
  },

  async findById(vehicleId: string) {
    const row = await prisma.vehicle.findFirst({
      where: { id: vehicleId, isActive: true },
      include: vehicleInclude,
    });
    return row ? mapVehicleRow(row) : null;
  },

  async listVehicles(params) {
    const where = {
      isActive: true,
      ...(params.agencyId ? { agencyId: params.agencyId } : {}),
      ...(params.driverProfileId
        ? params.assignedOnly
          ? {
              assignments: {
                some: { driverProfileId: params.driverProfileId, isActive: true },
              },
            }
          : {
              OR: [
                { ownerDriverProfileId: params.driverProfileId },
                {
                  assignments: {
                    some: { driverProfileId: params.driverProfileId, isActive: true },
                  },
                },
              ],
            }
        : {}),
      ...(params.verificationStatus ? { verificationStatus: params.verificationStatus } : {}),
      ...(params.operationalStatus ? { operationalStatus: params.operationalStatus } : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.vehicle.findMany({
        where,
        include: vehicleInclude,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      prisma.vehicle.count({ where }),
    ]);

    return {
      items: rows.map((row) => {
        const { ownerUserId: _omit, ...view } = mapVehicleRow(row);
        return view;
      }),
      total,
    };
  },

  async createVehicle(params): Promise<VehicleView> {
    const { actorUserId, agencyId, ownerDriverProfileId, input } = params;
    const created = await prisma.$transaction(async (tx) => {
      const existing = await tx.vehicle.findFirst({
        where: { registrationNumber: input.registrationNumber, isActive: true },
        select: { id: true },
      });

      if (existing) {
        throw new ConflictError(
          'An active vehicle with this registration number is already registered',
          'DUPLICATE_VEHICLE',
        );
      }

      const vehicle = await tx.vehicle.create({
        data: {
          agencyId,
          ownerDriverProfileId,
          registrationNumber: input.registrationNumber,
          category: input.category,
          manufacturer: input.manufacturer,
          model: input.model,
          manufacturingYear: input.manufacturingYear,
          seatingCapacity: input.seatingCapacity,
          fuelType: input.fuelType,
          verificationStatus: WorkflowVerificationStatus.NOT_SUBMITTED,
          operationalStatus: VehicleOperationalStatus.INACTIVE,
        },
        include: vehicleInclude,
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'VEHICLE_REGISTERED',
          entityType: 'Vehicle',
          entityId: vehicle.id,
          metadata: {
            registrationNumber: vehicle.registrationNumber,
            category: vehicle.category,
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return mapVehicleRow(vehicle);
    });

    const { ownerUserId: _omit, ...view } = created;
    return view;
  },

  async updateVehicle(params): Promise<VehicleView> {
    const { vehicleId, actorUserId, agencyId, input } = params;
    const updated = await prisma.$transaction(async (tx) => {
      const vehicle = await tx.vehicle.update({
        where: { id: vehicleId },
        data: {
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.manufacturer !== undefined ? { manufacturer: input.manufacturer } : {}),
          ...(input.model !== undefined ? { model: input.model } : {}),
          ...(input.manufacturingYear !== undefined
            ? { manufacturingYear: input.manufacturingYear }
            : {}),
          ...(input.seatingCapacity !== undefined
            ? { seatingCapacity: input.seatingCapacity }
            : {}),
          ...(input.fuelType !== undefined ? { fuelType: input.fuelType } : {}),
          ...(input.operationalStatus !== undefined
            ? { operationalStatus: input.operationalStatus }
            : {}),
        },
        include: vehicleInclude,
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'VEHICLE_UPDATED',
          entityType: 'Vehicle',
          entityId: vehicle.id,
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return mapVehicleRow(vehicle);
    });

    const { ownerUserId: _omit, ...view } = updated;
    return view;
  },

  async assignDriver(params): Promise<VehicleAssignmentView> {
    const { vehicleId, driverProfileId, agencyId, actorUserId } = params;
    return prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.vehicleAssignment.updateMany({
        where: { vehicleId, isActive: true },
        data: {
          isActive: false,
          unassignedAt: now,
          unassignmentReason: 'REASSIGNED',
        },
      });

      const assignment = await tx.vehicleAssignment.create({
        data: {
          vehicleId,
          driverProfileId,
          agencyId,
          assignedByUserId: actorUserId,
          isActive: true,
          assignedAt: now,
        },
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'VEHICLE_DRIVER_ASSIGNED',
          entityType: 'VehicleAssignment',
          entityId: assignment.id,
          metadata: { vehicleId, driverProfileId },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return assignment;
    });
  },

  async unassignDriver(params): Promise<VehicleAssignmentView> {
    const { vehicleId, agencyId, actorUserId, reason } = params;
    return prisma.$transaction(async (tx) => {
      const active = await tx.vehicleAssignment.findFirst({
        where: { vehicleId, isActive: true },
      });

      if (!active) {
        throw new NotFoundError('No active driver assignment found for this vehicle');
      }

      const updated = await tx.vehicleAssignment.update({
        where: { id: active.id },
        data: {
          isActive: false,
          unassignedAt: new Date(),
          unassignmentReason: reason ?? 'UNASSIGNED',
        },
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'VEHICLE_DRIVER_UNASSIGNED',
          entityType: 'VehicleAssignment',
          entityId: updated.id,
          metadata: {
            vehicleId,
            driverProfileId: active.driverProfileId,
            ...(reason ? { reason } : {}),
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  },

  async isStorageObjectReadyForUser(userId: string, storageObjectId: string): Promise<boolean> {
    const found = await prisma.storageObject.findFirst({
      where: {
        id: storageObjectId,
        ownerUserId: userId,
        uploadStatus: StorageUploadStatus.UPLOADED,
        documentRecord: null,
      },
      select: { id: true },
    });
    return found !== null;
  },

  async submitDocument(params): Promise<VehicleView> {
    const { vehicleId, agencyId, actorUserId, input } = params;
    const result = await prisma.$transaction(async (tx) => {
      let verificationCase = await tx.verificationCase.findFirst({
        where: { ownerType: DocumentOwnerType.VEHICLE, vehicleId },
        orderBy: { createdAt: 'desc' },
      });

      const now = new Date();
      if (!verificationCase) {
        verificationCase = await tx.verificationCase.create({
          data: {
            ownerType: DocumentOwnerType.VEHICLE,
            vehicleId,
            agencyId,
            status: WorkflowVerificationStatus.PENDING_REVIEW,
            submittedByUserId: actorUserId,
            submittedAt: now,
          },
        });
      } else if (
        verificationCase.status === WorkflowVerificationStatus.NOT_SUBMITTED ||
        verificationCase.status === WorkflowVerificationStatus.RESUBMISSION_REQUIRED ||
        verificationCase.status === WorkflowVerificationStatus.REJECTED
      ) {
        const previousStatus = verificationCase.status;
        verificationCase = await tx.verificationCase.update({
          where: { id: verificationCase.id },
          data: {
            status: WorkflowVerificationStatus.PENDING_REVIEW,
            submittedByUserId: actorUserId,
            submittedAt: now,
            rejectionReason: null,
          },
        });

        await tx.verificationReviewHistory.create({
          data: {
            verificationCaseId: verificationCase.id,
            fromStatus: previousStatus,
            toStatus: WorkflowVerificationStatus.PENDING_REVIEW,
            actorUserId,
            notes: 'Vehicle document submitted or resubmitted',
          },
        });
      }

      const documentNumberHash = input.documentNumber
        ? createHash('sha256').update(input.documentNumber.trim().toUpperCase()).digest('hex')
        : null;

      await tx.documentRecord.create({
        data: {
          verificationCaseId: verificationCase.id,
          ownerType: DocumentOwnerType.VEHICLE,
          ownerUserId: actorUserId,
          agencyId,
          vehicleId,
          documentType: input.documentType,
          storageObjectId: input.storageObjectId,
          documentNumberHash,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          status: WorkflowVerificationStatus.PENDING_REVIEW,
        },
      });

      const updatedVehicle = await tx.vehicle.update({
        where: { id: vehicleId },
        data: { verificationStatus: WorkflowVerificationStatus.PENDING_REVIEW },
        include: vehicleInclude,
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'VEHICLE_DOCUMENT_SUBMITTED',
          entityType: 'Vehicle',
          entityId: vehicleId,
          metadata: {
            documentType: input.documentType,
            storageObjectId: input.storageObjectId,
            verificationCaseId: verificationCase.id,
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return mapVehicleRow(updatedVehicle);
    });

    const { ownerUserId: _omit, ...view } = result;
    return view;
  },
};

export function assertVehicleApprovedForOperation(vehicle: {
  verificationStatus: WorkflowVerificationStatus;
}): void {
  if (vehicle.verificationStatus !== WorkflowVerificationStatus.APPROVED) {
    throw new ForbiddenError(
      'Unapproved vehicles cannot be activated or assigned for operational use',
      'VEHICLE_NOT_APPROVED',
    );
  }
}
