import { prisma } from '../../config/database.js';
import { createStorageProvider } from '../../config/storage.js';
import {
  AccountStatus,
  AgencyRole,
  DocumentOwnerType,
  DocumentType,
  NotificationChannel,
  NotificationDeliveryStatus,
  StorageUploadStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { enqueueEmailJob } from '../../jobs/producers/phase2-jobs.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/app-error.js';
import { recordAdminAction } from '../../shared/utils/audit-log.js';
import {
  DocumentsService,
  prismaDocumentsRepository,
  syncParentEntityVerificationStatus,
} from './documents.service.js';
import { assertVerificationTransition } from './verification-state-machine.js';
import type { VerificationCaseView } from './verification.types.js';

export const REQUIRED_DRIVER_APPROVAL_DOCUMENT_TYPES = [
  DocumentType.IDENTITY_CARD,
  DocumentType.DRIVING_LICENCE,
] as const;

export interface VerificationRepository {
  findCaseById(caseId: string): Promise<VerificationCaseView | null>;
  canUserViewCase(userId: string, verificationCase: VerificationCaseView): Promise<boolean>;
  transitionCase(params: {
    caseId: string;
    targetStatus: WorkflowVerificationStatus;
    reviewerUserId: string;
    actorRole?: string;
    reason?: string;
    notes?: string;
    documentIds?: string[];
    requestId?: string;
    ipAddress?: string;
  }): Promise<{ updatedCase: VerificationCaseView; notifyUserId?: string; notifyEmail?: string }>;
}

const caseInclude = {
  documents: {
    orderBy: { createdAt: 'desc' as const },
    select: {
      id: true,
      documentType: true,
      storageObjectId: true,
      status: true,
      expiresAt: true,
      rejectionReason: true,
      createdAt: true,
    },
  },
  reviewHistory: {
    orderBy: { createdAt: 'desc' as const },
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      actorUserId: true,
      reason: true,
      notes: true,
      createdAt: true,
    },
  },
};

export const prismaVerificationRepository: VerificationRepository = {
  async findCaseById(caseId: string): Promise<VerificationCaseView | null> {
    return prisma.verificationCase.findUnique({
      where: { id: caseId },
      include: caseInclude,
    });
  },

  async canUserViewCase(userId: string, verificationCase: VerificationCaseView): Promise<boolean> {
    if (verificationCase.submittedByUserId === userId) {
      return true;
    }

    if (
      verificationCase.ownerType === DocumentOwnerType.DRIVER &&
      verificationCase.driverProfileId
    ) {
      const driver = await prisma.driverProfile.findFirst({
        where: { id: verificationCase.driverProfileId, userId },
        select: { id: true },
      });
      return driver !== null;
    }

    if (verificationCase.ownerType === DocumentOwnerType.AGENCY && verificationCase.agencyId) {
      const member = await prisma.agencyMembership.findFirst({
        where: {
          agencyId: verificationCase.agencyId,
          userId,
          isActive: true,
          role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
        },
        select: { id: true },
      });
      return member !== null;
    }

    if (verificationCase.ownerType === DocumentOwnerType.VEHICLE && verificationCase.vehicleId) {
      const vehicle = await prisma.vehicle.findUnique({
        where: { id: verificationCase.vehicleId },
        select: {
          agencyId: true,
          ownerDriverProfile: { select: { userId: true } },
        },
      });
      if (!vehicle) {
        return false;
      }
      if (vehicle.ownerDriverProfile?.userId === userId) {
        return true;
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
        return member !== null;
      }
    }

    return false;
  },

  async transitionCase(params) {
    const { caseId, targetStatus, reviewerUserId, actorRole, reason, notes, documentIds } = params;
    return prisma.$transaction(async (tx) => {
      const existing = await tx.verificationCase.findUnique({
        where: { id: caseId },
        include: {
          documents: {
            select: {
              id: true,
              documentType: true,
              status: true,
              storageObject: { select: { uploadStatus: true } },
            },
          },
        },
      });

      if (!existing) {
        throw new NotFoundError('Verification case not found', 'VERIFICATION_CASE_NOT_FOUND');
      }

      assertVerificationTransition(existing.status, targetStatus);

      if (
        targetStatus === WorkflowVerificationStatus.APPROVED &&
        existing.ownerType === DocumentOwnerType.DRIVER &&
        existing.driverProfileId
      ) {
        const driverProfile = await tx.driverProfile.findUnique({
          where: { id: existing.driverProfileId },
          select: {
            id: true,
            user: {
              select: {
                id: true,
                isActive: true,
                accountStatus: true,
                deletedAt: true,
              },
            },
          },
        });
        if (
          !driverProfile ||
          !driverProfile.user.isActive ||
          driverProfile.user.accountStatus !== AccountStatus.ACTIVE ||
          driverProfile.user.deletedAt !== null
        ) {
          throw new ConflictError(
            'Cannot approve verification because the driver account is inactive or deleted',
            'DRIVER_ACCOUNT_INACTIVE',
          );
        }

        const uploadedTypes = new Set(
          existing.documents
            .filter((doc) => doc.storageObject.uploadStatus === StorageUploadStatus.UPLOADED)
            .map((doc) => doc.documentType),
        );
        const missingRequired = REQUIRED_DRIVER_APPROVAL_DOCUMENT_TYPES.filter(
          (docType) => !uploadedTypes.has(docType),
        );
        if (missingRequired.length > 0) {
          throw new BadRequestError(
            `Cannot approve driver application without uploaded required documents: ${missingRequired.join(', ')}`,
            missingRequired.map((docType) => ({
              field: 'documents',
              message: `Missing uploaded required document: ${docType}`,
            })),
            'MISSING_REQUIRED_DOCUMENTS',
          );
        }
      }

      const uniqueDocumentIds = documentIds ? [...new Set(documentIds)] : [];
      let targetedDocLabels: string[] = [];
      if (
        targetStatus === WorkflowVerificationStatus.RESUBMISSION_REQUIRED &&
        uniqueDocumentIds.length > 0
      ) {
        const matchedDocs = existing.documents.filter((doc) => uniqueDocumentIds.includes(doc.id));
        if (matchedDocs.length !== uniqueDocumentIds.length) {
          throw new BadRequestError(
            'One or more selected documents do not belong to this verification case',
            [],
            'INVALID_DOCUMENT_SELECTION',
          );
        }
        targetedDocLabels = matchedDocs.map((doc) => doc.documentType);
      }

      const now = new Date();
      await tx.verificationCase.update({
        where: { id: existing.id },
        data: {
          status: targetStatus,
          reviewerId: reviewerUserId,
          reviewedAt: now,
          ...(targetStatus === WorkflowVerificationStatus.REJECTED ||
          targetStatus === WorkflowVerificationStatus.SUSPENDED
            ? { rejectionReason: reason ?? null }
            : {}),
          ...(targetStatus === WorkflowVerificationStatus.RESUBMISSION_REQUIRED
            ? { resubmissionNotes: reason ?? notes ?? null }
            : {}),
          ...(targetStatus === WorkflowVerificationStatus.APPROVED
            ? { rejectionReason: null, resubmissionNotes: null }
            : {}),
        },
      });

      if (
        targetStatus === WorkflowVerificationStatus.RESUBMISSION_REQUIRED &&
        uniqueDocumentIds.length > 0
      ) {
        await tx.documentRecord.updateMany({
          where: {
            verificationCaseId: existing.id,
            id: { in: uniqueDocumentIds },
          },
          data: {
            status: WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
            rejectionReason: reason ?? null,
          },
        });
      } else {
        await tx.documentRecord.updateMany({
          where: { verificationCaseId: existing.id },
          data: {
            status: targetStatus,
            ...(targetStatus === WorkflowVerificationStatus.REJECTED ||
            targetStatus === WorkflowVerificationStatus.RESUBMISSION_REQUIRED
              ? { rejectionReason: reason ?? null }
              : targetStatus === WorkflowVerificationStatus.APPROVED
                ? { rejectionReason: null }
                : {}),
          },
        });
      }

      const effectiveNotes =
        targetedDocLabels.length > 0
          ? `${notes ? `${notes} | ` : ''}Targeted documents: ${targetedDocLabels.join(', ')}`
          : (notes ?? null);

      await tx.verificationReviewHistory.create({
        data: {
          verificationCaseId: existing.id,
          fromStatus: existing.status,
          toStatus: targetStatus,
          actorUserId: reviewerUserId,
          reason: reason ?? null,
          notes: effectiveNotes,
        },
      });

      const parentSync = await syncParentEntityVerificationStatus({
        tx,
        ownerType: existing.ownerType,
        driverProfileId: existing.driverProfileId,
        agencyId: existing.agencyId,
        vehicleId: existing.vehicleId,
        targetStatus,
        ...(reason ? { reason } : {}),
      });

      await recordAdminAction(
        {
          actorUserId: reviewerUserId,
          actorRole: actorRole ?? 'PLATFORM_REVIEWER',
          action: `VERIFICATION_${targetStatus}`,
          targetType: 'VerificationCase',
          targetId: existing.id,
          reason:
            reason ??
            effectiveNotes ??
            `Verification status transitioned from ${existing.status} to ${targetStatus}`,
          beforeState: { status: existing.status },
          afterState: {
            status: targetStatus,
            ...(uniqueDocumentIds.length > 0 ? { documentIds: uniqueDocumentIds } : {}),
          },
          metadata: {
            ownerType: existing.ownerType,
            driverProfileId: existing.driverProfileId,
            agencyId: existing.agencyId,
            fromStatus: existing.status,
            toStatus: targetStatus,
            ...(uniqueDocumentIds.length > 0
              ? { targetedDocumentIds: uniqueDocumentIds, targetedDocLabels }
              : {}),
            ...(reason ? { reason } : {}),
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      let notifyEmail: string | undefined;
      if (parentSync.notifyUserId) {
        const user = await tx.user.findUnique({
          where: { id: parentSync.notifyUserId },
          select: { email: true },
        });
        notifyEmail = user?.email;

        if (
          targetStatus === WorkflowVerificationStatus.APPROVED ||
          targetStatus === WorkflowVerificationStatus.REJECTED ||
          targetStatus === WorkflowVerificationStatus.RESUBMISSION_REQUIRED ||
          targetStatus === WorkflowVerificationStatus.SUSPENDED
        ) {
          const title =
            targetStatus === WorkflowVerificationStatus.APPROVED
              ? 'Driver verification approved'
              : targetStatus === WorkflowVerificationStatus.REJECTED
                ? 'Driver verification rejected'
                : targetStatus === WorkflowVerificationStatus.RESUBMISSION_REQUIRED
                  ? 'Document resubmission requested'
                  : 'Verification suspended';
          const body = `Your ${existing.ownerType.toLowerCase()} verification status is now ${targetStatus}.${reason ? ` Reason: ${reason}` : ''}`;

          await tx.notificationRecord.create({
            data: {
              userId: parentSync.notifyUserId,
              eventType: `VERIFICATION_${targetStatus}`,
              channel: NotificationChannel.IN_APP,
              title,
              body,
              metadata: {
                verificationCaseId: existing.id,
                driverProfileId: existing.driverProfileId,
                targetStatus,
                ...(targetedDocLabels.length > 0 ? { targetedDocLabels } : {}),
              },
              deliveryStatus: NotificationDeliveryStatus.DISPATCHED,
              idempotencyKey: `verification-${existing.id}-${targetStatus}-${now.getTime()}`,
              dispatchedAt: now,
            },
          });
        }
      }

      const updatedCase = await tx.verificationCase.findUnique({
        where: { id: existing.id },
        include: caseInclude,
      });

      if (!updatedCase) {
        throw new Error('Failed to reload verification case');
      }

      return {
        updatedCase,
        ...(parentSync.notifyUserId ? { notifyUserId: parentSync.notifyUserId } : {}),
        ...(notifyEmail ? { notifyEmail } : {}),
      };
    });
  },
};

export class VerificationService {
  constructor(private readonly repo: VerificationRepository = prismaVerificationRepository) {}

  async getCaseDetails(params: {
    caseId: string;
    actorUserId: string;
    isPlatformReviewer: boolean;
  }): Promise<VerificationCaseView> {
    const found = await this.repo.findCaseById(params.caseId);
    if (!found) {
      throw new NotFoundError('Verification case not found', 'VERIFICATION_CASE_NOT_FOUND');
    }

    if (!params.isPlatformReviewer) {
      const allowed = await this.repo.canUserViewCase(params.actorUserId, found);
      if (!allowed) {
        throw new ForbiddenError('You are not authorized to view this verification case');
      }
    }

    return found;
  }

  async transitionVerification(params: {
    caseId: string;
    targetStatus: WorkflowVerificationStatus;
    reviewerUserId: string;
    actorRole?: string;
    reason?: string;
    notes?: string;
    documentIds?: string[];
    requestId?: string;
    ipAddress?: string;
  }): Promise<VerificationCaseView> {
    const result = await this.repo.transitionCase(params);

    if (
      result.notifyEmail &&
      (params.targetStatus === WorkflowVerificationStatus.APPROVED ||
        params.targetStatus === WorkflowVerificationStatus.REJECTED ||
        params.targetStatus === WorkflowVerificationStatus.RESUBMISSION_REQUIRED)
    ) {
      await enqueueEmailJob({
        idempotencyKey: `verification-${params.caseId}-${params.targetStatus}-${result.updatedCase.reviewedAt?.toISOString() ?? 'now'}`,
        to: result.notifyEmail,
        subject: `ISHAARA verification status updated: ${params.targetStatus}`,
        text: `Your ${result.updatedCase.ownerType.toLowerCase()} verification status is now ${params.targetStatus}.${params.reason ? ` Reason: ${params.reason}` : ''}`,
        category: 'VERIFICATION_STATUS',
      });
    }

    return result.updatedCase;
  }
}

export const documentsService = new DocumentsService(
  prismaDocumentsRepository,
  createStorageProvider,
);
export const verificationService = new VerificationService();
