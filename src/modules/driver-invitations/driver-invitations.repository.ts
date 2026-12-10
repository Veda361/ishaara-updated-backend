import { createHash, randomBytes } from 'node:crypto';
import { prisma } from '../../config/database.js';
import {
  AgencyRole,
  DriverCategory,
  DriverOnboardingStatus,
  InvitationStatus,
  MembershipStatus,
  VerificationStatus,
} from '../../generated/prisma/enums.js';
import { AppError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import type {
  AcceptInvitationResult,
  AgencyInvitationSummary,
  InvitationValidationView,
} from './driver-invitations.types.js';

export function generateRawInvitationToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashInvitationToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export interface InvitationLookupRecord {
  id: string;
  agencyId: string;
  agencyName: string;
  agencySlug: string;
  phoneNumber: string;
  email: string | null;
  targetRole: AgencyRole;
  status: InvitationStatus;
  expiresAt: Date;
  acceptedByUserId: string | null;
}

export interface DriverInvitationsRepository {
  createInvitation(params: {
    agencyId: string;
    invitedByUserId: string;
    phoneNumber: string;
    email?: string;
    targetRole: AgencyRole;
    tokenHash: string;
    expiresAt: Date;
    requestId?: string;
    ipAddress?: string;
  }): Promise<{ invitation: AgencyInvitationSummary; agencyName: string }>;
  listByAgency(agencyId: string): Promise<AgencyInvitationSummary[]>;
  resendInvitation(params: {
    agencyId: string;
    invitationId: string;
    actorUserId: string;
    newTokenHash: string;
    newExpiresAt: Date;
    requestId?: string;
    ipAddress?: string;
  }): Promise<{ invitation: AgencyInvitationSummary; agencyName: string } | null>;
  revokeInvitation(params: {
    agencyId: string;
    invitationId: string;
    actorUserId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyInvitationSummary | null>;
  findByTokenHash(tokenHash: string): Promise<InvitationLookupRecord | null>;
  markExpired(invitationId: string): Promise<void>;
  acceptInvitation(params: {
    invitationId: string;
    userId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AcceptInvitationResult>;
  rejectInvitation(params: {
    invitationId: string;
    userId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<void>;
}

const invitationSelect = {
  id: true,
  agencyId: true,
  phoneNumber: true,
  email: true,
  targetRole: true,
  status: true,
  expiresAt: true,
  acceptedAt: true,
  rejectedAt: true,
  revokedAt: true,
  lastSentAt: true,
  resendCount: true,
  createdAt: true,
} as const;

export const prismaDriverInvitationsRepository: DriverInvitationsRepository = {
  async createInvitation(params) {
    return prisma.$transaction(async (tx) => {
      const now = new Date();
      // Expire any stale PENDING invite for this phone first so valid re-invites succeed cleanly
      await tx.agencyInvitation.updateMany({
        where: {
          agencyId: params.agencyId,
          phoneNumber: params.phoneNumber,
          status: InvitationStatus.PENDING,
          expiresAt: { lte: now },
        },
        data: { status: InvitationStatus.EXPIRED },
      });

      const activeExisting = await tx.agencyInvitation.findFirst({
        where: {
          agencyId: params.agencyId,
          phoneNumber: params.phoneNumber,
          status: InvitationStatus.PENDING,
          expiresAt: { gt: now },
        },
        select: { id: true },
      });

      if (activeExisting) {
        throw new ConflictError(
          'An active pending invitation already exists for this phone number',
          'DUPLICATE_INVITATION',
        );
      }

      const agency = await tx.agency.findUnique({
        where: { id: params.agencyId },
        select: { name: true },
      });
      if (!agency) {
        throw new NotFoundError('Agency not found', 'AGENCY_NOT_FOUND');
      }

      const created = await tx.agencyInvitation.create({
        data: {
          agencyId: params.agencyId,
          invitedByUserId: params.invitedByUserId,
          phoneNumber: params.phoneNumber,
          email: params.email ?? null,
          targetRole: params.targetRole,
          tokenHash: params.tokenHash,
          status: InvitationStatus.PENDING,
          expiresAt: params.expiresAt,
          lastSentAt: now,
        },
        select: invitationSelect,
      });

      await recordAuditLog(
        {
          actorId: params.invitedByUserId,
          agencyId: params.agencyId,
          action: 'INVITATION_CREATED',
          entityType: 'AgencyInvitation',
          entityId: created.id,
          metadata: { targetRole: params.targetRole },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return { invitation: created, agencyName: agency.name };
    });
  },

  async listByAgency(agencyId: string): Promise<AgencyInvitationSummary[]> {
    const now = new Date();
    await prisma.agencyInvitation.updateMany({
      where: {
        agencyId,
        status: InvitationStatus.PENDING,
        expiresAt: { lte: now },
      },
      data: { status: InvitationStatus.EXPIRED },
    });

    return prisma.agencyInvitation.findMany({
      where: { agencyId },
      orderBy: { createdAt: 'desc' },
      select: invitationSelect,
    });
  },

  async resendInvitation(params) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.agencyInvitation.findFirst({
        where: { id: params.invitationId, agencyId: params.agencyId },
        include: { agency: { select: { name: true } } },
      });

      if (!existing) {
        return null;
      }

      if (existing.status !== InvitationStatus.PENDING) {
        throw new ConflictError(
          `Cannot resend invitation in status ${existing.status}`,
          'INVITATION_NOT_PENDING',
        );
      }

      const now = new Date();
      if (existing.expiresAt <= now) {
        await tx.agencyInvitation.update({
          where: { id: existing.id },
          data: { status: InvitationStatus.EXPIRED },
        });
        throw new AppError('Invitation has already expired', 410, 'INVITATION_EXPIRED');
      }

      const updated = await tx.agencyInvitation.update({
        where: { id: existing.id },
        data: {
          tokenHash: params.newTokenHash,
          expiresAt: params.newExpiresAt,
          lastSentAt: now,
          resendCount: { increment: 1 },
        },
        select: invitationSelect,
      });

      await recordAuditLog(
        {
          actorId: params.actorUserId,
          agencyId: params.agencyId,
          action: 'INVITATION_RESENT',
          entityType: 'AgencyInvitation',
          entityId: updated.id,
          metadata: { resendCount: updated.resendCount },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return { invitation: updated, agencyName: existing.agency.name };
    });
  },

  async revokeInvitation(params): Promise<AgencyInvitationSummary | null> {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.agencyInvitation.findFirst({
        where: { id: params.invitationId, agencyId: params.agencyId },
        select: invitationSelect,
      });

      if (!existing) {
        return null;
      }

      if (existing.status !== InvitationStatus.PENDING) {
        throw new ConflictError(
          `Cannot revoke invitation in status ${existing.status}`,
          'INVITATION_NOT_PENDING',
        );
      }

      const updated = await tx.agencyInvitation.update({
        where: { id: existing.id },
        data: {
          status: InvitationStatus.REVOKED,
          revokedAt: new Date(),
        },
        select: invitationSelect,
      });

      await recordAuditLog(
        {
          actorId: params.actorUserId,
          agencyId: params.agencyId,
          action: 'INVITATION_REVOKED',
          entityType: 'AgencyInvitation',
          entityId: updated.id,
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  },

  async findByTokenHash(tokenHash: string): Promise<InvitationLookupRecord | null> {
    const row = await prisma.agencyInvitation.findUnique({
      where: { tokenHash },
      include: {
        agency: {
          select: { name: true, slug: true },
        },
      },
    });

    if (!row) {
      return null;
    }

    return {
      id: row.id,
      agencyId: row.agencyId,
      agencyName: row.agency.name,
      agencySlug: row.agency.slug,
      phoneNumber: row.phoneNumber,
      email: row.email,
      targetRole: row.targetRole,
      status: row.status,
      expiresAt: row.expiresAt,
      acceptedByUserId: row.acceptedByUserId,
    };
  },

  async markExpired(invitationId: string): Promise<void> {
    await prisma.agencyInvitation.updateMany({
      where: { id: invitationId, status: InvitationStatus.PENDING },
      data: { status: InvitationStatus.EXPIRED },
    });
  },

  async acceptInvitation(params): Promise<AcceptInvitationResult> {
    return prisma.$transaction(async (tx) => {
      const invitation = await tx.agencyInvitation.findUnique({
        where: { id: params.invitationId },
      });

      if (!invitation) {
        throw new NotFoundError('Invitation not found', 'INVITATION_NOT_FOUND');
      }

      if (invitation.status === InvitationStatus.ACCEPTED) {
        if (invitation.acceptedByUserId === params.userId) {
          const existingMembership = await tx.agencyMembership.findUnique({
            where: {
              agencyId_userId: {
                agencyId: invitation.agencyId,
                userId: params.userId,
              },
            },
          });
          const driverProfile = await tx.driverProfile.findUnique({
            where: { userId: params.userId },
            select: { id: true },
          });

          if (existingMembership) {
            return {
              invitationId: invitation.id,
              agencyId: invitation.agencyId,
              membershipId: existingMembership.id,
              role: existingMembership.role,
              driverProfileId: driverProfile?.id ?? null,
              alreadyAccepted: true,
            };
          }
        }
        throw new ConflictError(
          'Invitation token has already been used',
          'INVITATION_ALREADY_USED',
        );
      }

      if (invitation.status !== InvitationStatus.PENDING) {
        throw new ConflictError(
          `Invitation is no longer active (${invitation.status})`,
          'INVITATION_INACTIVE',
        );
      }

      const now = new Date();
      if (invitation.expiresAt <= now) {
        await tx.agencyInvitation.update({
          where: { id: invitation.id },
          data: { status: InvitationStatus.EXPIRED },
        });
        throw new AppError('Invitation has expired', 410, 'INVITATION_EXPIRED');
      }

      const claimed = await tx.agencyInvitation.updateMany({
        where: {
          id: invitation.id,
          status: InvitationStatus.PENDING,
          expiresAt: { gt: now },
        },
        data: {
          status: InvitationStatus.ACCEPTED,
          acceptedAt: now,
          acceptedByUserId: params.userId,
        },
      });

      if (claimed.count === 0) {
        throw new ConflictError('Invitation has already been claimed', 'INVITATION_ALREADY_USED');
      }

      const membership = await tx.agencyMembership.upsert({
        where: {
          agencyId_userId: {
            agencyId: invitation.agencyId,
            userId: params.userId,
          },
        },
        create: {
          agencyId: invitation.agencyId,
          userId: params.userId,
          role: invitation.targetRole,
          status: MembershipStatus.ACTIVE,
          invitationId: invitation.id,
          isActive: true,
          joinedAt: now,
        },
        update: {
          role: invitation.targetRole,
          status: MembershipStatus.ACTIVE,
          invitationId: invitation.id,
          isActive: true,
          revokedAt: null,
          revocationReason: null,
        },
      });

      let driverProfileId: string | null = null;
      if (invitation.targetRole === AgencyRole.AGENCY_DRIVER) {
        const driverProfile = await tx.driverProfile.upsert({
          where: { userId: params.userId },
          create: {
            userId: params.userId,
            driverCategory: DriverCategory.AGENCY,
            onboardingStatus: DriverOnboardingStatus.NOT_STARTED,
          },
          update: {},
          select: { id: true },
        });

        driverProfileId = driverProfile.id;

        await tx.agencyDriver.upsert({
          where: {
            agencyId_driverProfileId: {
              agencyId: invitation.agencyId,
              driverProfileId: driverProfile.id,
            },
          },
          create: {
            agencyId: invitation.agencyId,
            driverProfileId: driverProfile.id,
            approvalStatus: VerificationStatus.PENDING,
            onboardingStatus: DriverOnboardingStatus.NOT_STARTED,
            canPublishJourneys: false,
            isActive: true,
            joinedAt: now,
          },
          update: {
            isActive: true,
            suspendedAt: null,
          },
        });
      }

      await recordAuditLog(
        {
          actorId: params.userId,
          agencyId: invitation.agencyId,
          action: 'INVITATION_ACCEPTED',
          entityType: 'AgencyInvitation',
          entityId: invitation.id,
          metadata: {
            membershipId: membership.id,
            role: membership.role,
            driverProfileId,
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return {
        invitationId: invitation.id,
        agencyId: invitation.agencyId,
        membershipId: membership.id,
        role: membership.role,
        driverProfileId,
        alreadyAccepted: false,
      };
    });
  },

  async rejectInvitation(params): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const now = new Date();
      const updated = await tx.agencyInvitation.updateMany({
        where: {
          id: params.invitationId,
          status: InvitationStatus.PENDING,
          expiresAt: { gt: now },
        },
        data: {
          status: InvitationStatus.REJECTED,
          rejectedAt: now,
        },
      });

      if (updated.count === 0) {
        throw new ConflictError(
          'Invitation cannot be rejected because it is no longer pending',
          'INVITATION_INACTIVE',
        );
      }

      await recordAuditLog(
        {
          actorId: params.userId,
          action: 'INVITATION_REJECTED',
          entityType: 'AgencyInvitation',
          entityId: params.invitationId,
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );
    });
  },
};

export function toInvitationValidationView(
  record: InvitationLookupRecord,
): InvitationValidationView {
  const isExpired = record.status === InvitationStatus.PENDING && record.expiresAt <= new Date();
  const effectiveStatus = isExpired ? InvitationStatus.EXPIRED : record.status;
  return {
    valid: effectiveStatus === InvitationStatus.PENDING,
    status: effectiveStatus,
    agencyId: record.agencyId,
    agencyName: record.agencyName,
    agencySlug: record.agencySlug,
    targetRole: record.targetRole,
    expiresAt: record.expiresAt,
  };
}
