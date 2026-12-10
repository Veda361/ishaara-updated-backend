import { createHash, randomBytes } from 'node:crypto';
import { prisma } from '../../config/database.js';
import {
  AgencyOperationalStatus,
  AgencyRole,
  DocumentOwnerType,
  MembershipStatus,
  StorageUploadStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import type {
  CreateAgencyInput,
  SubmitAgencyDocumentInput,
  UpdateAgencyInput,
} from './agencies.schema.js';
import type { AgencyVerificationView, AgencyView } from './agencies.types.js';

export interface AgenciesRepository {
  createAgencyWithOwner(params: {
    ownerUserId: string;
    slug: string;
    input: CreateAgencyInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyView>;
  findById(agencyId: string): Promise<AgencyView | null>;
  updateAgency(params: {
    agencyId: string;
    actorUserId: string;
    input: UpdateAgencyInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyView | null>;
  isStorageObjectReadyForUser(userId: string, storageObjectId: string): Promise<boolean>;
  getVerificationView(agencyId: string): Promise<AgencyVerificationView | null>;
  submitAgencyDocument(params: {
    agencyId: string;
    actorUserId: string;
    input: SubmitAgencyDocumentInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyVerificationView>;
}

export function buildAgencySlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const suffix = randomBytes(3).toString('hex');
  return `${base || 'agency'}-${suffix}`;
}

export const prismaAgenciesRepository: AgenciesRepository = {
  async createAgencyWithOwner(params): Promise<AgencyView> {
    const { ownerUserId, slug, input } = params;
    return prisma.$transaction(async (tx) => {
      const agency = await tx.agency.create({
        data: {
          name: input.name,
          legalName: input.legalName ?? input.name,
          displayName: input.displayName ?? input.name,
          slug,
          contactEmail: input.contactEmail ?? null,
          contactPhone: input.contactPhone ?? null,
          addressLine1: input.addressLine1 ?? null,
          city: input.city ?? null,
          state: input.state ?? null,
          postalCode: input.postalCode ?? null,
          country: input.country,
          registrationNumber: input.registrationNumber ?? null,
          ownerId: ownerUserId,
          verificationStatus: VerificationStatus.PENDING,
          workflowStatus: WorkflowVerificationStatus.NOT_SUBMITTED,
          operationalStatus: AgencyOperationalStatus.INACTIVE,
        },
      });

      await tx.agencyMembership.create({
        data: {
          agencyId: agency.id,
          userId: ownerUserId,
          role: AgencyRole.AGENCY_OWNER,
          status: MembershipStatus.ACTIVE,
          isActive: true,
        },
      });

      await recordAuditLog(
        {
          actorId: ownerUserId,
          agencyId: agency.id,
          action: 'AGENCY_CREATED',
          entityType: 'Agency',
          entityId: agency.id,
          metadata: { slug: agency.slug },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return agency;
    });
  },

  async findById(agencyId: string): Promise<AgencyView | null> {
    return prisma.agency.findFirst({
      where: { id: agencyId, isActive: true },
    });
  },

  async updateAgency(params): Promise<AgencyView | null> {
    const { agencyId, actorUserId, input } = params;
    return prisma.$transaction(async (tx) => {
      const existing = await tx.agency.findFirst({ where: { id: agencyId, isActive: true } });
      if (!existing) {
        return null;
      }

      const updated = await tx.agency.update({
        where: { id: agencyId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.legalName !== undefined ? { legalName: input.legalName } : {}),
          ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
          ...(input.contactEmail !== undefined ? { contactEmail: input.contactEmail } : {}),
          ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
          ...(input.addressLine1 !== undefined ? { addressLine1: input.addressLine1 } : {}),
          ...(input.city !== undefined ? { city: input.city } : {}),
          ...(input.state !== undefined ? { state: input.state } : {}),
          ...(input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
          ...(input.registrationNumber !== undefined
            ? { registrationNumber: input.registrationNumber }
            : {}),
        },
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'AGENCY_UPDATED',
          entityType: 'Agency',
          entityId: agencyId,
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

  async getVerificationView(agencyId: string): Promise<AgencyVerificationView | null> {
    const agency = await prisma.agency.findFirst({
      where: { id: agencyId, isActive: true },
      include: {
        verificationCases: {
          where: { ownerType: DocumentOwnerType.AGENCY },
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            documents: { orderBy: { createdAt: 'desc' } },
          },
        },
      },
    });

    if (!agency) {
      return null;
    }

    const activeCase = agency.verificationCases[0] ?? null;

    return {
      agencyId: agency.id,
      workflowStatus: agency.workflowStatus,
      operationalStatus: agency.operationalStatus,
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

  async submitAgencyDocument(params): Promise<AgencyVerificationView> {
    const { agencyId, actorUserId, input } = params;
    await prisma.$transaction(async (tx) => {
      let verificationCase = await tx.verificationCase.findFirst({
        where: {
          ownerType: DocumentOwnerType.AGENCY,
          agencyId,
        },
        orderBy: { createdAt: 'desc' },
      });

      const now = new Date();
      if (!verificationCase) {
        verificationCase = await tx.verificationCase.create({
          data: {
            ownerType: DocumentOwnerType.AGENCY,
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
            notes: 'Agency submitted or resubmitted verification document',
          },
        });
      }

      const documentNumberHash = input.documentNumber
        ? createHash('sha256').update(input.documentNumber.trim().toUpperCase()).digest('hex')
        : null;

      await tx.documentRecord.create({
        data: {
          verificationCaseId: verificationCase.id,
          ownerType: DocumentOwnerType.AGENCY,
          ownerUserId: actorUserId,
          agencyId,
          documentType: input.documentType,
          storageObjectId: input.storageObjectId,
          documentNumberHash,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          status: WorkflowVerificationStatus.PENDING_REVIEW,
        },
      });

      await tx.agency.update({
        where: { id: agencyId },
        data: {
          workflowStatus: WorkflowVerificationStatus.PENDING_REVIEW,
          verificationStatus: VerificationStatus.PENDING,
        },
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'AGENCY_DOCUMENT_SUBMITTED',
          entityType: 'Agency',
          entityId: agencyId,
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

    const view = await prismaAgenciesRepository.getVerificationView(agencyId);
    if (!view) {
      throw new Error('Failed to load agency verification view after submission');
    }
    return view;
  },
};
