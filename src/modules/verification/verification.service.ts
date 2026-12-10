import { prisma } from '../../config/database.js';
import { createStorageProvider } from '../../config/storage.js';
import {
  AgencyRole,
  DocumentOwnerType,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { enqueueEmailJob } from '../../jobs/producers/phase2-jobs.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import {
  DocumentsService,
  prismaDocumentsRepository,
  syncParentEntityVerificationStatus,
} from './documents.service.js';
import { assertVerificationTransition } from './verification-state-machine.js';
import type { VerificationCaseView } from './verification.types.js';

export interface VerificationRepository {
  findCaseById(caseId: string): Promise<VerificationCaseView | null>;
  canUserViewCase(userId: string, verificationCase: VerificationCaseView): Promise<boolean>;
  transitionCase(params: {
    caseId: string;
    targetStatus: WorkflowVerificationStatus;
    reviewerUserId: string;
    reason?: string;
    notes?: string;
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
    const { caseId, targetStatus, reviewerUserId, reason, notes } = params;
    return prisma.$transaction(async (tx) => {
      const existing = await tx.verificationCase.findUnique({
        where: { id: caseId },
      });

      if (!existing) {
        throw new NotFoundError('Verification case not found', 'VERIFICATION_CASE_NOT_FOUND');
      }

      assertVerificationTransition(existing.status, targetStatus);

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

      await tx.verificationReviewHistory.create({
        data: {
          verificationCaseId: existing.id,
          fromStatus: existing.status,
          toStatus: targetStatus,
          actorUserId: reviewerUserId,
          reason: reason ?? null,
          notes: notes ?? null,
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

      await recordAuditLog(
        {
          actorId: reviewerUserId,
          agencyId: existing.agencyId,
          action: `VERIFICATION_${targetStatus}`,
          entityType: 'VerificationCase',
          entityId: existing.id,
          metadata: {
            ownerType: existing.ownerType,
            fromStatus: existing.status,
            toStatus: targetStatus,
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
    reason?: string;
    notes?: string;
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
