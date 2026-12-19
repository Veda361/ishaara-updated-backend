import { prisma } from '../../config/database.js';
import { storageConfig } from '../../config/storage.js';
import {
  AgencyOperationalStatus,
  AgencyRole,
  DocumentOwnerType,
  DriverCategory,
  DriverOnboardingStatus,
  GlobalRole,
  StorageUploadStatus,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { enqueueOrphanedDocumentCleanup } from '../../jobs/producers/phase2-jobs.js';
import {
  buildControlledObjectKey,
  normalizeMimeType,
  validateFileMagicBytes,
  validateUploadMetadata,
} from '../../providers/storage/file-validation.js';
import type { StorageProvider } from '../../providers/storage/storage.provider.js';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
} from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import type { PresignUploadInput } from './verification.schema.js';
import type {
  OwnedStorageDocumentView,
  PresignedDownloadResult,
  PresignedUploadResult,
  StorageObjectView,
} from './verification.types.js';

export interface DocumentsRepository {
  canUploadForScope(params: {
    userId: string;
    scope: PresignUploadInput['scope'];
    ownerResourceId?: string;
  }): Promise<{ authorized: boolean; resolvedOwnerId: string }>;
  createPendingStorageObject(params: {
    ownerUserId: string;
    objectKey: string;
    bucket: string;
    mimeType: string;
    fileExtension: string;
    sizeBytes: number;
  }): Promise<StorageObjectView>;
  findStorageObjectById(id: string): Promise<{
    storageObject: StorageObjectView;
    documentRecord: {
      ownerType: DocumentOwnerType;
      ownerUserId: string;
      agencyId: string | null;
      vehicleId: string | null;
    } | null;
  } | null>;
  markUploaded(params: {
    storageObjectId: string;
    userId: string;
    checksumSha256?: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<StorageObjectView>;
  listOwnedUploadedObjects?(params: {
    userId: string;
    scope?: PresignUploadInput['scope'];
    limit: number;
  }): Promise<OwnedStorageDocumentView[]>;
  isAgencyManagerOrOwner(userId: string, agencyId: string): Promise<boolean>;
}

export const prismaDocumentsRepository: DocumentsRepository = {
  async canUploadForScope({ userId, scope, ownerResourceId }) {
    if (scope === 'passengers') {
      return { authorized: true, resolvedOwnerId: userId };
    }

    if (scope === 'drivers') {
      if (!ownerResourceId) {
        return { authorized: true, resolvedOwnerId: userId };
      }
      const driver = await prisma.driverProfile.findFirst({
        where: { id: ownerResourceId, userId },
        select: { id: true },
      });
      return { authorized: driver !== null, resolvedOwnerId: userId };
    }

    if (scope === 'agencies') {
      if (!ownerResourceId) {
        return { authorized: false, resolvedOwnerId: '' };
      }
      const member = await prisma.agencyMembership.findFirst({
        where: {
          agencyId: ownerResourceId,
          userId,
          isActive: true,
          role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
        },
        select: { id: true },
      });
      return { authorized: member !== null, resolvedOwnerId: ownerResourceId };
    }

    // vehicles
    if (!ownerResourceId) {
      return { authorized: false, resolvedOwnerId: '' };
    }
    const vehicle = await prisma.vehicle.findUnique({
      where: { id: ownerResourceId },
      select: {
        id: true,
        agencyId: true,
        ownerDriverProfile: { select: { userId: true } },
      },
    });
    if (!vehicle) {
      return { authorized: false, resolvedOwnerId: '' };
    }
    if (vehicle.ownerDriverProfile?.userId === userId) {
      return { authorized: true, resolvedOwnerId: vehicle.id };
    }
    if (vehicle.agencyId) {
      const member = await prisma.agencyMembership.findFirst({
        where: {
          agencyId: vehicle.agencyId,
          userId,
          isActive: true,
          role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
        },
        select: { id: true },
      });
      return { authorized: member !== null, resolvedOwnerId: vehicle.id };
    }
    return { authorized: false, resolvedOwnerId: '' };
  },

  async createPendingStorageObject(params): Promise<StorageObjectView> {
    return prisma.storageObject.create({
      data: {
        ownerUserId: params.ownerUserId,
        objectKey: params.objectKey,
        bucket: params.bucket,
        mimeType: params.mimeType,
        fileExtension: params.fileExtension,
        sizeBytes: params.sizeBytes,
        uploadStatus: StorageUploadStatus.PENDING_UPLOAD,
      },
    });
  },

  async findStorageObjectById(id: string) {
    const row = await prisma.storageObject.findUnique({
      where: { id },
      include: {
        documentRecord: {
          select: {
            ownerType: true,
            ownerUserId: true,
            agencyId: true,
            vehicleId: true,
          },
        },
      },
    });
    if (!row) {
      return null;
    }
    return {
      storageObject: row,
      documentRecord: row.documentRecord,
    };
  },

  async markUploaded(params): Promise<StorageObjectView> {
    return prisma.$transaction(async (tx) => {
      const updated = await tx.storageObject.update({
        where: { id: params.storageObjectId },
        data: {
          uploadStatus: StorageUploadStatus.UPLOADED,
          uploadedAt: new Date(),
          ...(params.checksumSha256 ? { checksumSha256: params.checksumSha256 } : {}),
        },
      });

      await recordAuditLog(
        {
          actorId: params.userId,
          action: 'STORAGE_OBJECT_UPLOAD_CONFIRMED',
          entityType: 'StorageObject',
          entityId: updated.id,
          metadata: { mimeType: updated.mimeType, sizeBytes: updated.sizeBytes },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  },

  async listOwnedUploadedObjects(params): Promise<OwnedStorageDocumentView[]> {
    const rows = await prisma.storageObject.findMany({
      where: {
        ownerUserId: params.userId,
        uploadStatus: StorageUploadStatus.UPLOADED,
        ...(params.scope
          ? {
              OR: [
                { objectKey: { startsWith: `private/${params.scope}/` } },
                { objectKey: { startsWith: `${params.scope}/` } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: params.limit,
      select: {
        id: true,
        objectKey: true,
        mimeType: true,
        fileExtension: true,
        sizeBytes: true,
        uploadStatus: true,
        uploadedAt: true,
        createdAt: true,
        documentRecord: {
          select: {
            id: true,
            documentType: true,
            status: true,
            rejectionReason: true,
          },
        },
      },
    });

    return rows;
  },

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
};

export class DocumentsService {
  constructor(
    private readonly repo: DocumentsRepository = prismaDocumentsRepository,
    private readonly getStorageProvider: () => StorageProvider,
  ) {}

  async requestPresignedUpload(params: {
    userId: string;
    input: PresignUploadInput;
  }): Promise<PresignedUploadResult> {
    if (
      (params.input.scope === 'agencies' || params.input.scope === 'vehicles') &&
      !params.input.ownerResourceId
    ) {
      throw new BadRequestError(
        `ownerResourceId is required when uploading for scope "${params.input.scope}"`,
      );
    }

    const scopeAccess = await this.repo.canUploadForScope({
      userId: params.userId,
      scope: params.input.scope,
      ...(params.input.ownerResourceId ? { ownerResourceId: params.input.ownerResourceId } : {}),
    });
    if (!scopeAccess.authorized) {
      throw new ForbiddenError('You are not authorized to upload files for this resource');
    }

    const validatedFile = validateUploadMetadata({
      fileName: params.input.fileName,
      mimeType: params.input.mimeType,
      sizeBytes: params.input.sizeBytes,
      maxSizeBytes: storageConfig.maxFileSizeBytes,
      purpose: params.input.purpose,
    });

    const storageProvider = this.getStorageProvider();
    if (storageProvider.name === 'disabled') {
      throw new ServiceUnavailableError(
        'Object storage is currently disabled. Configure STORAGE_PROVIDER and bucket credentials.',
        [],
        'STORAGE_DISABLED',
      );
    }

    const objectKey = buildControlledObjectKey({
      scope: params.input.scope,
      ownerId: scopeAccess.resolvedOwnerId,
      category: params.input.category,
      extension: validatedFile.extension,
    });

    const storageObj = await this.repo.createPendingStorageObject({
      ownerUserId: params.userId,
      objectKey,
      bucket: storageConfig.bucket ?? 'private',
      mimeType: validatedFile.mimeType,
      fileExtension: validatedFile.extension,
      sizeBytes: validatedFile.sizeBytes,
    });

    const presigned = await storageProvider.createPresignedUploadUrl({
      key: objectKey,
      contentType: validatedFile.mimeType,
      maxBytes: validatedFile.sizeBytes,
      expiresInSeconds: storageConfig.signedUrlExpiresInSeconds,
    });

    await enqueueOrphanedDocumentCleanup({
      storageObjectId: storageObj.id,
      objectKey,
    });

    return {
      storageObjectId: storageObj.id,
      objectKey,
      uploadUrl: presigned.url,
      expiresInSeconds: presigned.expiresInSeconds,
      requiredHeaders: {
        'Content-Type': validatedFile.mimeType,
      },
    };
  }

  async confirmUpload(params: {
    storageObjectId: string;
    userId: string;
    checksumSha256?: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<StorageObjectView> {
    const found = await this.repo.findStorageObjectById(params.storageObjectId);
    if (!found) {
      throw new NotFoundError('Storage object not found', 'STORAGE_OBJECT_NOT_FOUND');
    }

    if (found.storageObject.ownerUserId !== params.userId) {
      throw new ForbiddenError('Cannot confirm upload belonging to another user');
    }

    if (found.storageObject.uploadStatus === StorageUploadStatus.DELETED) {
      throw new BadRequestError('Storage object has been deleted');
    }

    if (found.storageObject.uploadStatus === StorageUploadStatus.UPLOADED) {
      return found.storageObject;
    }

    const storageProvider = this.getStorageProvider();
    if (storageProvider.name !== 'disabled') {
      const metadata = await storageProvider.getObjectMetadata(found.storageObject.objectKey);
      if (!metadata) {
        throw new BadRequestError(
          'Uploaded file was not found in private storage bucket',
          [],
          'OBJECT_NOT_UPLOADED',
        );
      }
      if (metadata.contentLength <= 0) {
        throw new BadRequestError('Uploaded file cannot be empty', [], 'EMPTY_UPLOADED_FILE');
      }
      if (metadata.contentLength > storageConfig.maxFileSizeBytes) {
        throw new BadRequestError('Uploaded object exceeds maximum allowed file size');
      }

      const expectedMime = normalizeMimeType(found.storageObject.mimeType);
      const uploadedMime = normalizeMimeType(metadata.contentType);
      if (!uploadedMime || uploadedMime !== expectedMime) {
        throw new BadRequestError(
          `Uploaded Content-Type "${uploadedMime || 'unknown'}" does not match expected MIME type "${expectedMime}"`,
          [],
          'MIME_TYPE_MISMATCH',
        );
      }

      const headerBytes = storageProvider.readObjectHeader
        ? await storageProvider.readObjectHeader(found.storageObject.objectKey, 64)
        : (await storageProvider.downloadObject(found.storageObject.objectKey)).body.subarray(
            0,
            64,
          );

      if (!headerBytes || headerBytes.length === 0) {
        throw new BadRequestError(
          'Unable to verify uploaded file contents in storage',
          [],
          'OBJECT_NOT_UPLOADED',
        );
      }

      if (!validateFileMagicBytes(expectedMime, headerBytes)) {
        throw new BadRequestError(
          'Uploaded file signature does not match declared MIME type',
          [],
          'FILE_SIGNATURE_MISMATCH',
        );
      }
    }

    return this.repo.markUploaded({
      storageObjectId: params.storageObjectId,
      userId: params.userId,
      ...(params.checksumSha256 ? { checksumSha256: params.checksumSha256 } : {}),
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });
  }

  async createAuthorizedDownloadUrl(params: {
    storageObjectId: string;
    actorUserId: string;
    isPlatformReviewer: boolean;
  }): Promise<PresignedDownloadResult> {
    const found = await this.repo.findStorageObjectById(params.storageObjectId);
    if (!found) {
      throw new NotFoundError('Storage object not found', 'STORAGE_OBJECT_NOT_FOUND');
    }

    const { storageObject, documentRecord } = found;
    if (storageObject.uploadStatus !== StorageUploadStatus.UPLOADED) {
      throw new BadRequestError('Document upload has not been completed');
    }

    let authorized = params.isPlatformReviewer || storageObject.ownerUserId === params.actorUserId;

    if (!authorized && documentRecord?.agencyId) {
      authorized = await this.repo.isAgencyManagerOrOwner(
        params.actorUserId,
        documentRecord.agencyId,
      );
    }

    if (!authorized) {
      throw new ForbiddenError(
        'You are not authorized to access this sensitive document',
        'DOCUMENT_ACCESS_DENIED',
      );
    }

    const storageProvider = this.getStorageProvider();
    if (storageProvider.name === 'disabled') {
      throw new ServiceUnavailableError(
        'Object storage is currently disabled. Configure STORAGE_PROVIDER and bucket credentials.',
        [],
        'STORAGE_DISABLED',
      );
    }

    const signed = await storageProvider.createPresignedDownloadUrl({
      key: storageObject.objectKey,
      expiresInSeconds: storageConfig.signedUrlExpiresInSeconds,
    });

    return {
      storageObjectId: storageObject.id,
      downloadUrl: signed.url,
      expiresInSeconds: signed.expiresInSeconds,
    };
  }

  async listMyUploadedDocuments(params: {
    userId: string;
    scope?: PresignUploadInput['scope'];
    limit?: number;
  }): Promise<OwnedStorageDocumentView[]> {
    if (!this.repo.listOwnedUploadedObjects) {
      return [];
    }
    return this.repo.listOwnedUploadedObjects({
      userId: params.userId,
      ...(params.scope ? { scope: params.scope } : {}),
      limit: params.limit ?? 50,
    });
  }
}

export async function syncParentEntityVerificationStatus(params: {
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
  ownerType: DocumentOwnerType;
  driverProfileId: string | null;
  agencyId: string | null;
  vehicleId: string | null;
  targetStatus: WorkflowVerificationStatus;
  reason?: string;
}): Promise<{ notifyUserId?: string }> {
  const { tx, ownerType, driverProfileId, agencyId, vehicleId, targetStatus, reason } = params;
  const now = new Date();

  if (ownerType === DocumentOwnerType.DRIVER && driverProfileId) {
    const driver = await tx.driverProfile.findUnique({
      where: { id: driverProfileId },
      select: { id: true, userId: true, driverCategory: true },
    });
    if (!driver) {
      return {};
    }

    const isApproved = targetStatus === WorkflowVerificationStatus.APPROVED;
    const isRejectedOrSuspended =
      targetStatus === WorkflowVerificationStatus.REJECTED ||
      targetStatus === WorkflowVerificationStatus.SUSPENDED;

    await tx.driverProfile.update({
      where: { id: driver.id },
      data: {
        workflowStatus: targetStatus,
        verificationStatus: isApproved
          ? VerificationStatus.VERIFIED
          : targetStatus === WorkflowVerificationStatus.REJECTED
            ? VerificationStatus.REJECTED
            : targetStatus === WorkflowVerificationStatus.SUSPENDED
              ? VerificationStatus.SUSPENDED
              : VerificationStatus.PENDING,
        onboardingStatus: isApproved
          ? DriverOnboardingStatus.APPROVED
          : targetStatus === WorkflowVerificationStatus.UNDER_REVIEW
            ? DriverOnboardingStatus.UNDER_REVIEW
            : targetStatus === WorkflowVerificationStatus.REJECTED
              ? DriverOnboardingStatus.REJECTED
              : targetStatus === WorkflowVerificationStatus.SUSPENDED
                ? DriverOnboardingStatus.SUSPENDED
                : DriverOnboardingStatus.DOCUMENTS_SUBMITTED,
        isPlatformApproved: isApproved,
        ...(isApproved ? { approvedAt: now, rejectionReason: null } : {}),
        ...(isRejectedOrSuspended ? { isAvailable: false, rejectionReason: reason ?? null } : {}),
        ...(targetStatus === WorkflowVerificationStatus.RESUBMISSION_REQUIRED
          ? { rejectionReason: reason ?? null }
          : {}),
      },
    });

    if (isApproved && driver.driverCategory === DriverCategory.INDIVIDUAL) {
      await tx.user.update({
        where: { id: driver.userId },
        data: { globalRole: GlobalRole.INDIVIDUAL_DRIVER },
      });
    }

    return { notifyUserId: driver.userId };
  }

  if (ownerType === DocumentOwnerType.AGENCY && agencyId) {
    const agency = await tx.agency.findUnique({
      where: { id: agencyId },
      select: { id: true, ownerId: true },
    });
    if (!agency) {
      return {};
    }

    const isApproved = targetStatus === WorkflowVerificationStatus.APPROVED;
    await tx.agency.update({
      where: { id: agency.id },
      data: {
        workflowStatus: targetStatus,
        verificationStatus: isApproved
          ? VerificationStatus.VERIFIED
          : targetStatus === WorkflowVerificationStatus.REJECTED
            ? VerificationStatus.REJECTED
            : targetStatus === WorkflowVerificationStatus.SUSPENDED
              ? VerificationStatus.SUSPENDED
              : VerificationStatus.PENDING,
        operationalStatus: isApproved
          ? AgencyOperationalStatus.ACTIVE
          : targetStatus === WorkflowVerificationStatus.SUSPENDED
            ? AgencyOperationalStatus.SUSPENDED
            : AgencyOperationalStatus.INACTIVE,
      },
    });

    return agency.ownerId ? { notifyUserId: agency.ownerId } : {};
  }

  if (ownerType === DocumentOwnerType.VEHICLE && vehicleId) {
    const vehicle = await tx.vehicle.findUnique({
      where: { id: vehicleId },
      select: {
        id: true,
        ownerDriverProfile: { select: { userId: true } },
        agency: { select: { ownerId: true } },
      },
    });
    if (!vehicle) {
      return {};
    }

    const isApproved = targetStatus === WorkflowVerificationStatus.APPROVED;
    await tx.vehicle.update({
      where: { id: vehicle.id },
      data: {
        verificationStatus: targetStatus,
        operationalStatus: isApproved
          ? VehicleOperationalStatus.ACTIVE
          : targetStatus === WorkflowVerificationStatus.SUSPENDED
            ? VehicleOperationalStatus.SUSPENDED
            : VehicleOperationalStatus.INACTIVE,
      },
    });

    const notifyUserId = vehicle.ownerDriverProfile?.userId ?? vehicle.agency?.ownerId ?? undefined;
    return notifyUserId ? { notifyUserId } : {};
  }

  return {};
}
