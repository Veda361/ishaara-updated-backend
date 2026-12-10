import { VerificationStatus, WorkflowVerificationStatus } from '../../generated/prisma/enums.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { prismaDriversRepository, type DriversRepository } from './drivers.repository.js';
import type {
  OnboardDriverInput,
  SubmitDriverDocumentInput,
  UpdateDriverProfileInput,
} from './drivers.schema.js';
import type { DriverProfileView, DriverVerificationView } from './drivers.types.js';

export function isDriverOperationallyApproved(driver: DriverProfileView): boolean {
  if (driver.isPlatformApproved && driver.workflowStatus === WorkflowVerificationStatus.APPROVED) {
    return true;
  }

  return driver.agencyAssociations.some(
    (assoc) => assoc.isActive && assoc.approvalStatus === VerificationStatus.VERIFIED,
  );
}

export class DriversService {
  constructor(private readonly repo: DriversRepository = prismaDriversRepository) {}

  async onboardDriver(params: {
    userId: string;
    input: OnboardDriverInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<DriverProfileView> {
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

    return this.repo.upsertOnboarding(params);
  }

  async getMyDriverProfile(userId: string): Promise<DriverProfileView> {
    const profile = await this.repo.findByUserId(userId);
    if (!profile) {
      throw new NotFoundError('Driver profile has not been initialized', 'DRIVER_NOT_FOUND');
    }
    return profile;
  }

  async updateMyDriverProfile(params: {
    userId: string;
    input: UpdateDriverProfileInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<DriverProfileView> {
    const existing = await this.repo.findByUserId(params.userId);
    if (!existing) {
      throw new NotFoundError('Driver profile has not been initialized', 'DRIVER_NOT_FOUND');
    }

    if (params.input.isAvailable === true && !isDriverOperationallyApproved(existing)) {
      throw new ForbiddenError(
        'Unapproved driver cannot become operationally available',
        'DRIVER_NOT_APPROVED',
      );
    }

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

    const updated = await this.repo.updateProfile(params);
    if (!updated) {
      throw new NotFoundError('Driver profile not found', 'DRIVER_NOT_FOUND');
    }
    return updated;
  }

  async getMyVerificationStatus(userId: string): Promise<DriverVerificationView> {
    const view = await this.repo.getVerificationView(userId);
    if (!view) {
      throw new NotFoundError('Driver profile has not been initialized', 'DRIVER_NOT_FOUND');
    }
    return view;
  }

  async submitDriverDocument(params: {
    userId: string;
    input: SubmitDriverDocumentInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<DriverVerificationView> {
    const driver = await this.repo.findByUserId(params.userId);
    if (!driver) {
      throw new NotFoundError(
        'Complete driver onboarding before submitting documents',
        'DRIVER_NOT_FOUND',
      );
    }

    const ready = await this.repo.isStorageObjectReadyForUser(
      params.userId,
      params.input.storageObjectId,
    );
    if (!ready) {
      throw new ForbiddenError(
        'Storage object is invalid, not uploaded, already linked, or owned by another user',
        'INVALID_STORAGE_OBJECT',
      );
    }

    return this.repo.submitDocument({
      userId: params.userId,
      driverProfileId: driver.id,
      input: params.input,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });
  }
}

export const driversService = new DriversService();
