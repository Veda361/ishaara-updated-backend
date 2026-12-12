import { prisma } from '../../config/database.js';
import {
  AgencyRole,
  DriverOnboardingStatus,
  MembershipStatus,
} from '../../generated/prisma/enums.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import type {
  ReviewAgencyDriverInput,
  UpdateAgencyMembershipInput,
} from './agency-members.schema.js';
import type {
  AgencyDriverListItemView,
  AgencyDriverRecordView,
  AgencyMemberView,
} from './agency-members.types.js';

export interface AgencyMembersRepository {
  listByAgency(agencyId: string): Promise<AgencyMemberView[]>;
  listDriversByAgency?: (agencyId: string) => Promise<AgencyDriverListItemView[]>;
  updateMembership(params: {
    agencyId: string;
    membershipId: string;
    actorUserId: string;
    input: UpdateAgencyMembershipInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyMemberView | null>;
  revokeMembership(params: {
    agencyId: string;
    membershipId: string;
    actorUserId: string;
    reason?: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyMemberView | null>;
  reviewAgencyDriver(params: {
    agencyId: string;
    driverProfileId: string;
    actorUserId: string;
    input: ReviewAgencyDriverInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyDriverRecordView | null>;
}

export const prismaAgencyMembersRepository: AgencyMembersRepository = {
  async listByAgency(agencyId: string): Promise<AgencyMemberView[]> {
    const rows = await prisma.agencyMembership.findMany({
      where: { agencyId },
      orderBy: { createdAt: 'asc' },
      include: {
        user: {
          select: {
            name: true,
            email: true,
            phoneNumber: true,
          },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      agencyId: row.agencyId,
      userId: row.userId,
      userName: row.user.name,
      userEmail: row.user.email,
      userPhoneNumber: row.user.phoneNumber,
      role: row.role,
      status: row.status,
      isActive: row.isActive,
      joinedAt: row.joinedAt,
      revokedAt: row.revokedAt,
    }));
  },

  async listDriversByAgency(agencyId: string): Promise<AgencyDriverListItemView[]> {
    const rows = await prisma.agencyDriver.findMany({
      where: { agencyId },
      orderBy: { createdAt: 'asc' },
      include: {
        driverProfile: {
          select: {
            userId: true,
            user: {
              select: {
                name: true,
                email: true,
                phoneNumber: true,
              },
            },
          },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      agencyId: row.agencyId,
      driverProfileId: row.driverProfileId,
      approvalStatus: row.approvalStatus,
      onboardingStatus: row.onboardingStatus,
      canPublishJourneys: row.canPublishJourneys,
      isActive: row.isActive,
      approvedAt: row.approvedAt,
      suspendedAt: row.suspendedAt,
      rejectionReason: row.rejectionReason,
      userId: row.driverProfile.userId,
      userName: row.driverProfile.user.name,
      userEmail: row.driverProfile.user.email,
      userPhoneNumber: row.driverProfile.user.phoneNumber,
    }));
  },

  async updateMembership(params): Promise<AgencyMemberView | null> {
    const { agencyId, membershipId, actorUserId, input } = params;
    return prisma.$transaction(async (tx) => {
      const existing = await tx.agencyMembership.findFirst({
        where: { id: membershipId, agencyId },
      });
      if (!existing) {
        return null;
      }

      if (existing.role === AgencyRole.AGENCY_OWNER) {
        throw new ConflictError(
          'Primary agency owner membership cannot be downgraded or suspended here',
          'CANNOT_MODIFY_OWNER',
        );
      }

      if (existing.status === MembershipStatus.REVOKED) {
        throw new ConflictError('Revoked membership cannot be modified', 'MEMBERSHIP_REVOKED');
      }

      const nextStatus = input.status ?? existing.status;
      const nextIsActive = nextStatus === MembershipStatus.ACTIVE;

      const updated = await tx.agencyMembership.update({
        where: { id: existing.id },
        data: {
          ...(input.role ? { role: input.role } : {}),
          status: nextStatus,
          isActive: nextIsActive,
        },
        include: {
          user: { select: { name: true, email: true, phoneNumber: true } },
        },
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'AGENCY_MEMBERSHIP_UPDATED',
          entityType: 'AgencyMembership',
          entityId: updated.id,
          metadata: {
            previousRole: existing.role,
            nextRole: updated.role,
            previousStatus: existing.status,
            nextStatus: updated.status,
            ...(input.reason ? { reason: input.reason } : {}),
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return {
        id: updated.id,
        agencyId: updated.agencyId,
        userId: updated.userId,
        userName: updated.user.name,
        userEmail: updated.user.email,
        userPhoneNumber: updated.user.phoneNumber,
        role: updated.role,
        status: updated.status,
        isActive: updated.isActive,
        joinedAt: updated.joinedAt,
        revokedAt: updated.revokedAt,
      };
    });
  },

  async revokeMembership(params): Promise<AgencyMemberView | null> {
    const { agencyId, membershipId, actorUserId, reason } = params;
    return prisma.$transaction(async (tx) => {
      const existing = await tx.agencyMembership.findFirst({
        where: { id: membershipId, agencyId },
        include: {
          user: {
            select: {
              name: true,
              email: true,
              phoneNumber: true,
              driverProfile: { select: { id: true } },
            },
          },
        },
      });
      if (!existing) {
        return null;
      }

      if (existing.role === AgencyRole.AGENCY_OWNER) {
        throw new ConflictError('Primary agency owner cannot be revoked', 'CANNOT_REVOKE_OWNER');
      }

      if (existing.status === MembershipStatus.REVOKED) {
        return {
          id: existing.id,
          agencyId: existing.agencyId,
          userId: existing.userId,
          userName: existing.user.name,
          userEmail: existing.user.email,
          userPhoneNumber: existing.user.phoneNumber,
          role: existing.role,
          status: existing.status,
          isActive: existing.isActive,
          joinedAt: existing.joinedAt,
          revokedAt: existing.revokedAt,
        };
      }

      const now = new Date();
      const updated = await tx.agencyMembership.update({
        where: { id: existing.id },
        data: {
          status: MembershipStatus.REVOKED,
          isActive: false,
          revokedAt: now,
          revocationReason: reason ?? null,
        },
      });

      if (existing.user.driverProfile) {
        await tx.agencyDriver.updateMany({
          where: {
            agencyId,
            driverProfileId: existing.user.driverProfile.id,
          },
          data: {
            isActive: false,
            canPublishJourneys: false,
            suspendedAt: now,
          },
        });
      }

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'AGENCY_MEMBERSHIP_REVOKED',
          entityType: 'AgencyMembership',
          entityId: updated.id,
          metadata: {
            targetUserId: existing.userId,
            ...(reason ? { reason } : {}),
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return {
        id: updated.id,
        agencyId: updated.agencyId,
        userId: updated.userId,
        userName: existing.user.name,
        userEmail: existing.user.email,
        userPhoneNumber: existing.user.phoneNumber,
        role: updated.role,
        status: updated.status,
        isActive: updated.isActive,
        joinedAt: updated.joinedAt,
        revokedAt: updated.revokedAt,
      };
    });
  },

  async reviewAgencyDriver(params): Promise<AgencyDriverRecordView | null> {
    const { agencyId, driverProfileId, actorUserId, input } = params;
    return prisma.$transaction(async (tx) => {
      const existing = await tx.agencyDriver.findUnique({
        where: {
          agencyId_driverProfileId: {
            agencyId,
            driverProfileId,
          },
        },
      });

      if (!existing) {
        throw new NotFoundError(
          'Driver is not associated with this agency',
          'AGENCY_DRIVER_NOT_FOUND',
        );
      }

      const now = new Date();
      const isApproved = input.approvalStatus === 'VERIFIED';
      const nextOnboardingStatus =
        input.approvalStatus === 'VERIFIED'
          ? DriverOnboardingStatus.APPROVED
          : input.approvalStatus === 'REJECTED'
            ? DriverOnboardingStatus.REJECTED
            : DriverOnboardingStatus.SUSPENDED;

      const updated = await tx.agencyDriver.update({
        where: { id: existing.id },
        data: {
          approvalStatus: input.approvalStatus,
          onboardingStatus: nextOnboardingStatus,
          canPublishJourneys: isApproved ? (input.canPublishJourneys ?? true) : false,
          isActive: input.approvalStatus !== 'SUSPENDED',
          approvedAt: isApproved ? now : existing.approvedAt,
          suspendedAt: input.approvalStatus === 'SUSPENDED' ? now : null,
          rejectionReason: isApproved ? null : (input.rejectionReason ?? null),
        },
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action:
            input.approvalStatus === 'VERIFIED'
              ? 'AGENCY_DRIVER_APPROVED'
              : input.approvalStatus === 'REJECTED'
                ? 'AGENCY_DRIVER_REJECTED'
                : 'AGENCY_DRIVER_SUSPENDED',
          entityType: 'AgencyDriver',
          entityId: updated.id,
          metadata: {
            driverProfileId,
            approvalStatus: input.approvalStatus,
            ...(input.rejectionReason ? { rejectionReason: input.rejectionReason } : {}),
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  },
};
