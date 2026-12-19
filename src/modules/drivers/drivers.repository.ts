import { createHash } from 'node:crypto';
import { prisma } from '../../config/database.js';
import {
  DocumentOwnerType,
  DriverCategory,
  DriverOnboardingStatus,
  StorageUploadStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { ConflictError } from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import type {
  OnboardDriverInput,
  SubmitDriverDocumentInput,
  UpdateDriverProfileInput,
} from './drivers.schema.js';
import type { DriverProfileView, DriverVerificationView } from './drivers.types.js';

export interface DriversRepository {
  findByUserId(userId: string): Promise<DriverProfileView | null>;
  isOwnedUploadedObject(userId: string, objectKey: string): Promise<boolean>;
  isStorageObjectReadyForUser(userId: string, storageObjectId: string): Promise<boolean>;
  upsertOnboarding(params: {
    userId: string;
    input: OnboardDriverInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<DriverProfileView>;
  updateProfile(params: {
    userId: string;
    input: UpdateDriverProfileInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<DriverProfileView | null>;
  getVerificationView(userId: string): Promise<DriverVerificationView | null>;
  submitDocument(params: {
    userId: string;
    driverProfileId: string;
    input: SubmitDriverDocumentInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<DriverVerificationView>;
}

const driverInclude = {
  agencyAssociations: {
    select: {
      id: true,
      agencyId: true,
      approvalStatus: true,
      onboardingStatus: true,
      canPublishJourneys: true,
      isActive: true,
      joinedAt: true,
      agency: { select: { name: true } },
    },
  },
} as const;

export const prismaDriversRepository: DriversRepository = {
  async findByUserId(userId: string): Promise<DriverProfileView | null> {
    const row = await prisma.driverProfile.findUnique({
      where: { userId },
      include: driverInclude,
    });

    if (!row) {
      return null;
    }

    return {
      id: row.id,
      userId: row.userId,
      driverCategory: row.driverCategory,
      profilePhotoObjectKey: row.profilePhotoObjectKey,
      verificationStatus: row.verificationStatus,
      workflowStatus: row.workflowStatus,
      onboardingStatus: row.onboardingStatus,
      licenceReference: row.licenceReference,
      licenceExpiresAt: row.licenceExpiresAt,
      isPlatformApproved: row.isPlatformApproved,
      approvedAt: row.approvedAt,
      rejectionReason: row.rejectionReason,
      isAvailable: row.isAvailable,
      agencyAssociations: row.agencyAssociations.map((a) => ({
        id: a.id,
        agencyId: a.agencyId,
        agencyName: a.agency.name,
        approvalStatus: a.approvalStatus,
        onboardingStatus: a.onboardingStatus,
        canPublishJourneys: a.canPublishJourneys,
        isActive: a.isActive,
        joinedAt: a.joinedAt,
      })),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  },

  async isOwnedUploadedObject(userId: string, objectKey: string): Promise<boolean> {
    const found = await prisma.storageObject.findFirst({
      where: {
        objectKey,
        ownerUserId: userId,
        uploadStatus: StorageUploadStatus.UPLOADED,
      },
      select: { id: true },
    });
    return found !== null;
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

  async upsertOnboarding(params): Promise<DriverProfileView> {
    const { userId, input } = params;
    await prisma.$transaction(async (tx) => {
      const existing = await tx.driverProfile.findUnique({ where: { userId } });
      if (existing) {
        const isLockedOrApproved =
          existing.isPlatformApproved ||
          existing.workflowStatus === WorkflowVerificationStatus.APPROVED ||
          existing.onboardingStatus === DriverOnboardingStatus.APPROVED ||
          existing.workflowStatus === WorkflowVerificationStatus.PENDING_REVIEW ||
          existing.workflowStatus === WorkflowVerificationStatus.UNDER_REVIEW ||
          existing.onboardingStatus === DriverOnboardingStatus.DOCUMENTS_SUBMITTED ||
          existing.onboardingStatus === DriverOnboardingStatus.UNDER_REVIEW;

        if (isLockedOrApproved && input.driverCategory !== existing.driverCategory) {
          throw new ConflictError(
            'Driver operating category cannot be modified after submission or approval',
            'DRIVER_CATEGORY_LOCKED',
          );
        }
      }

      const licenceExpiresAt = input.licenceExpiresAt ? new Date(input.licenceExpiresAt) : null;
      const licenceNumberHash = input.licenceReference
        ? createHash('sha256').update(input.licenceReference.toUpperCase()).digest('hex')
        : undefined;

      const preserveCategory =
        existing &&
        (existing.isPlatformApproved ||
          existing.workflowStatus === WorkflowVerificationStatus.APPROVED ||
          existing.onboardingStatus === DriverOnboardingStatus.APPROVED ||
          existing.workflowStatus === WorkflowVerificationStatus.PENDING_REVIEW ||
          existing.workflowStatus === WorkflowVerificationStatus.UNDER_REVIEW)
          ? existing.driverCategory
          : input.driverCategory;

      const saved = await tx.driverProfile.upsert({
        where: { userId },
        create: {
          userId,
          driverCategory: input.driverCategory,
          profilePhotoObjectKey: input.profilePhotoObjectKey ?? null,
          licenceReference: input.licenceReference ?? null,
          licenceExpiresAt,
          ...(licenceNumberHash ? { licenceNumberHash } : {}),
          onboardingStatus: DriverOnboardingStatus.PROFILE_COMPLETED,
          workflowStatus: WorkflowVerificationStatus.NOT_SUBMITTED,
          verificationStatus: VerificationStatus.UNVERIFIED,
        },
        update: {
          driverCategory: preserveCategory,
          ...(input.profilePhotoObjectKey !== undefined
            ? { profilePhotoObjectKey: input.profilePhotoObjectKey }
            : {}),
          ...(input.licenceReference !== undefined
            ? { licenceReference: input.licenceReference }
            : {}),
          ...(input.licenceExpiresAt !== undefined ? { licenceExpiresAt } : {}),
          ...(licenceNumberHash ? { licenceNumberHash } : {}),
          // Never reset APPROVED / UNDER_REVIEW / DOCUMENTS_SUBMITTED back to PROFILE_COMPLETED or UNVERIFIED.
          ...(existing && existing.onboardingStatus === DriverOnboardingStatus.NOT_STARTED
            ? { onboardingStatus: DriverOnboardingStatus.PROFILE_COMPLETED }
            : {}),
        },
      });

      await recordAuditLog(
        {
          actorId: userId,
          action: existing ? 'DRIVER_ONBOARDING_UPDATED' : 'DRIVER_ONBOARDING_STARTED',
          entityType: 'DriverProfile',
          entityId: saved.id,
          metadata: { driverCategory: input.driverCategory },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );
    });

    const loaded = await prismaDriversRepository.findByUserId(userId);
    if (!loaded) {
      throw new Error('Failed to load driver profile after onboarding');
    }
    return loaded;
  },

  async updateProfile(params): Promise<DriverProfileView | null> {
    const { userId, input } = params;
    await prisma.driverProfile.update({
      where: { userId },
      data: {
        ...(input.profilePhotoObjectKey !== undefined
          ? { profilePhotoObjectKey: input.profilePhotoObjectKey }
          : {}),
        ...(input.licenceReference !== undefined
          ? {
              licenceReference: input.licenceReference,
              licenceNumberHash: createHash('sha256')
                .update(input.licenceReference.toUpperCase())
                .digest('hex'),
            }
          : {}),
        ...(input.licenceExpiresAt !== undefined
          ? {
              licenceExpiresAt: input.licenceExpiresAt ? new Date(input.licenceExpiresAt) : null,
            }
          : {}),
        ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
      },
    });

    return prismaDriversRepository.findByUserId(userId);
  },

  async getVerificationView(userId: string): Promise<DriverVerificationView | null> {
    const driver = await prisma.driverProfile.findUnique({
      where: { userId },
      include: {
        verificationCases: {
          where: { ownerType: DocumentOwnerType.DRIVER },
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            documents: {
              orderBy: { createdAt: 'desc' },
            },
          },
        },
      },
    });

    if (!driver) {
      return null;
    }

    const activeCase = driver.verificationCases[0] ?? null;

    return {
      driverProfileId: driver.id,
      workflowStatus: driver.workflowStatus,
      onboardingStatus: driver.onboardingStatus,
      isPlatformApproved: driver.isPlatformApproved,
      rejectionReason: driver.rejectionReason,
      activeCaseId: activeCase?.id ?? null,
      documents:
        activeCase?.documents.map((doc) => ({
          id: doc.id,
          documentType: doc.documentType,
          storageObjectId: doc.storageObjectId,
          expiresAt: doc.expiresAt,
          status: doc.status,
          rejectionReason: doc.rejectionReason,
          createdAt: doc.createdAt,
        })) ?? [],
    };
  },

  async submitDocument(params): Promise<DriverVerificationView> {
    const { userId, driverProfileId, input } = params;
    await prisma.$transaction(async (tx) => {
      // Serialize concurrent verification submissions for the same driver profile
      // so duplicate active verification cases cannot be created.
      await tx.$queryRaw`
        SELECT id FROM driver_profiles WHERE id = ${driverProfileId} FOR UPDATE
      `;

      const driverProfile = await tx.driverProfile.findUnique({
        where: { id: driverProfileId },
        select: {
          driverCategory: true,
          isPlatformApproved: true,
          workflowStatus: true,
          onboardingStatus: true,
          agencyAssociations: {
            where: { isActive: true },
            orderBy: { joinedAt: 'desc' },
            take: 1,
            select: { agencyId: true },
          },
        },
      });

      if (
        driverProfile &&
        (driverProfile.isPlatformApproved ||
          driverProfile.workflowStatus === WorkflowVerificationStatus.APPROVED ||
          driverProfile.onboardingStatus === DriverOnboardingStatus.APPROVED)
      ) {
        throw new ConflictError(
          'Driver verification is already approved and cannot be overwritten by onboarding submission.',
          'DRIVER_ALREADY_APPROVED',
        );
      }

      const agencyId =
        driverProfile !== null && driverProfile.driverCategory === DriverCategory.AGENCY
          ? (driverProfile.agencyAssociations[0]?.agencyId ?? null)
          : null;

      let verificationCase = await tx.verificationCase.findFirst({
        where: {
          ownerType: DocumentOwnerType.DRIVER,
          driverProfileId,
        },
        orderBy: { createdAt: 'desc' },
      });

      if (verificationCase?.status === WorkflowVerificationStatus.APPROVED) {
        throw new ConflictError(
          'Verification case is already approved and cannot be reset.',
          'DRIVER_ALREADY_APPROVED',
        );
      }

      const now = new Date();
      if (!verificationCase) {
        verificationCase = await tx.verificationCase.create({
          data: {
            ownerType: DocumentOwnerType.DRIVER,
            driverProfileId,
            agencyId,
            status: WorkflowVerificationStatus.PENDING_REVIEW,
            submittedByUserId: userId,
            submittedAt: now,
          },
        });

        await tx.verificationReviewHistory.create({
          data: {
            verificationCaseId: verificationCase.id,
            fromStatus: WorkflowVerificationStatus.NOT_SUBMITTED,
            toStatus: WorkflowVerificationStatus.PENDING_REVIEW,
            actorUserId: userId,
            notes: 'Driver verification application submitted',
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
            ...(agencyId && !verificationCase.agencyId ? { agencyId } : {}),
            submittedByUserId: userId,
            submittedAt: now,
            rejectionReason: null,
          },
        });

        await tx.verificationReviewHistory.create({
          data: {
            verificationCaseId: verificationCase.id,
            fromStatus: previousStatus,
            toStatus: WorkflowVerificationStatus.PENDING_REVIEW,
            actorUserId: userId,
            notes: 'Driver submitted or resubmitted verification document',
          },
        });
      }

      const documentNumberHash = input.documentNumber
        ? createHash('sha256').update(input.documentNumber.trim().toUpperCase()).digest('hex')
        : null;

      await tx.documentRecord.create({
        data: {
          verificationCaseId: verificationCase.id,
          ownerType: DocumentOwnerType.DRIVER,
          ownerUserId: userId,
          agencyId,
          documentType: input.documentType,
          storageObjectId: input.storageObjectId,
          documentNumberHash,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          status: WorkflowVerificationStatus.PENDING_REVIEW,
        },
      });

      await tx.driverProfile.update({
        where: { id: driverProfileId },
        data: {
          onboardingStatus: DriverOnboardingStatus.DOCUMENTS_SUBMITTED,
          workflowStatus: WorkflowVerificationStatus.PENDING_REVIEW,
          verificationStatus: VerificationStatus.PENDING,
          rejectionReason: null,
        },
      });

      await recordAuditLog(
        {
          actorId: userId,
          action: 'DRIVER_DOCUMENT_SUBMITTED',
          entityType: 'DriverProfile',
          entityId: driverProfileId,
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
    });

    const view = await prismaDriversRepository.getVerificationView(userId);
    if (!view) {
      throw new Error('Failed to load driver verification view after document submission');
    }
    return view;
  },
};
