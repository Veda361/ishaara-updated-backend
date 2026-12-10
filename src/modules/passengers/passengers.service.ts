import { ForbiddenError } from '../../shared/errors/app-error.js';
import { prismaPassengersRepository, type PassengersRepository } from './passengers.repository.js';
import type { UpsertPassengerProfileInput } from './passengers.schema.js';
import type { PassengerProfileView } from './passengers.types.js';

export class PassengersService {
  constructor(private readonly repo: PassengersRepository = prismaPassengersRepository) {}

  async getOrInitializeProfile(userId: string): Promise<PassengerProfileView> {
    const existing = await this.repo.findByUserId(userId);
    if (existing) {
      return existing;
    }

    return this.repo.upsertProfile({
      userId,
      data: {},
      isProfileCompleted: false,
    });
  }

  async updateMyProfile(params: {
    userId: string;
    input: UpsertPassengerProfileInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<PassengerProfileView> {
    if (params.input.profilePhotoObjectKey) {
      const owned = await this.repo.isOwnedUploadedObject(
        params.userId,
        params.input.profilePhotoObjectKey,
      );
      if (!owned) {
        throw new ForbiddenError(
          'Profile photo object key is invalid or does not belong to the authenticated user',
          'INVALID_STORAGE_OBJECT',
        );
      }
    }

    const existing = await this.repo.findByUserId(params.userId);
    const mergedEmergencyName =
      params.input.emergencyContactName !== undefined
        ? params.input.emergencyContactName
        : (existing?.emergencyContactName ?? null);
    const mergedEmergencyPhone =
      params.input.emergencyContactPhone !== undefined
        ? params.input.emergencyContactPhone
        : (existing?.emergencyContactPhone ?? null);

    const isProfileCompleted = Boolean(mergedEmergencyName && mergedEmergencyPhone);

    return this.repo.upsertProfile({
      userId: params.userId,
      data: params.input,
      isProfileCompleted,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });
  }
}

export const passengersService = new PassengersService();
