import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { StorageUploadStatus } from '../../generated/prisma/enums.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import type { UpsertPassengerProfileInput } from './passengers.schema.js';
import type { PassengerProfileView } from './passengers.types.js';

export interface PassengersRepository {
  findByUserId(userId: string): Promise<PassengerProfileView | null>;
  isOwnedUploadedObject(userId: string, objectKey: string): Promise<boolean>;
  upsertProfile(params: {
    userId: string;
    data: UpsertPassengerProfileInput;
    isProfileCompleted: boolean;
    requestId?: string;
    ipAddress?: string;
  }): Promise<PassengerProfileView>;
}

function mapPassengerProfile(row: {
  id: string;
  userId: string;
  profilePhotoObjectKey: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  preferences: Prisma.JsonValue | null;
  isProfileCompleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}): PassengerProfileView {
  return {
    id: row.id,
    userId: row.userId,
    profilePhotoObjectKey: row.profilePhotoObjectKey,
    emergencyContactName: row.emergencyContactName,
    emergencyContactPhone: row.emergencyContactPhone,
    preferences:
      row.preferences && typeof row.preferences === 'object' && !Array.isArray(row.preferences)
        ? row.preferences
        : null,
    isProfileCompleted: row.isProfileCompleted,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const prismaPassengersRepository: PassengersRepository = {
  async findByUserId(userId: string): Promise<PassengerProfileView | null> {
    const row = await prisma.passengerProfile.findUnique({ where: { userId } });
    return row ? mapPassengerProfile(row) : null;
  },

  async isOwnedUploadedObject(userId: string, objectKey: string): Promise<boolean> {
    const obj = await prisma.storageObject.findFirst({
      where: {
        objectKey,
        ownerUserId: userId,
        uploadStatus: StorageUploadStatus.UPLOADED,
      },
      select: { id: true },
    });
    return obj !== null;
  },

  async upsertProfile(params): Promise<PassengerProfileView> {
    const { userId, data, isProfileCompleted } = params;
    return prisma.$transaction(async (tx) => {
      const saved = await tx.passengerProfile.upsert({
        where: { userId },
        create: {
          userId,
          profilePhotoObjectKey: data.profilePhotoObjectKey ?? null,
          emergencyContactName: data.emergencyContactName ?? null,
          emergencyContactPhone: data.emergencyContactPhone ?? null,
          ...(data.preferences !== undefined ? { preferences: data.preferences } : {}),
          isProfileCompleted,
        },
        update: {
          ...(data.profilePhotoObjectKey !== undefined
            ? { profilePhotoObjectKey: data.profilePhotoObjectKey }
            : {}),
          ...(data.emergencyContactName !== undefined
            ? { emergencyContactName: data.emergencyContactName }
            : {}),
          ...(data.emergencyContactPhone !== undefined
            ? { emergencyContactPhone: data.emergencyContactPhone }
            : {}),
          ...(data.preferences !== undefined ? { preferences: data.preferences } : {}),
          isProfileCompleted,
        },
      });

      await recordAuditLog(
        {
          actorId: userId,
          action: 'PASSENGER_PROFILE_UPDATED',
          entityType: 'PassengerProfile',
          entityId: saved.id,
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return mapPassengerProfile(saved);
    });
  },
};
