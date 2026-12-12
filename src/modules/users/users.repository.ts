import { prisma } from '../../config/database.js';
import { AccountStatus } from '../../generated/prisma/enums.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import type { AccountStatusView, UserProfileView, UserSessionView } from './users.types.js';

export interface UsersRepository {
  findProfileById(userId: string): Promise<UserProfileView | null>;
  updateSelfProfile(
    userId: string,
    data: { name?: string; image?: string | null },
  ): Promise<UserProfileView | null>;
  findAccountStatus(userId: string): Promise<AccountStatusView | null>;
  transitionAccountLifecycle(input: {
    userId: string;
    nextStatus: AccountStatus;
    action: string;
    reason?: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AccountStatusView | null>;
  listSessions(userId: string, currentSessionId: string): Promise<UserSessionView[]>;
  revokeOwnedSession(input: {
    userId: string;
    sessionId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<boolean>;
}

export const prismaUsersRepository: UsersRepository = {
  async findProfileById(userId: string): Promise<UserProfileView | null> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        emailVerified: true,
        phoneNumber: true,
        phoneNumberVerified: true,
        globalRole: true,
        accountStatus: true,
        isPlatformReviewer: true,
        image: true,
        createdAt: true,
        updatedAt: true,
        agencyMemberships: {
          orderBy: { updatedAt: 'desc' },
          select: {
            agencyId: true,
            role: true,
            status: true,
            isActive: true,
            agency: { select: { name: true } },
          },
        },
      },
    });

    if (!user) {
      return null;
    }

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      phoneNumber: user.phoneNumber,
      phoneNumberVerified: user.phoneNumberVerified,
      globalRole: user.globalRole,
      accountStatus: user.accountStatus,
      isPlatformReviewer: user.isPlatformReviewer,
      image: user.image,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      agencyMemberships: user.agencyMemberships.map((m) => ({
        agencyId: m.agencyId,
        agencyName: m.agency.name,
        role: m.role,
        status: m.status,
        isActive: m.isActive,
      })),
    };
  },

  async updateSelfProfile(
    userId: string,
    data: { name?: string; image?: string | null },
  ): Promise<UserProfileView | null> {
    await prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.image !== undefined ? { image: data.image } : {}),
      },
    });

    return prismaUsersRepository.findProfileById(userId);
  },

  async findAccountStatus(userId: string): Promise<AccountStatusView | null> {
    return prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        accountStatus: true,
        isActive: true,
        deactivatedAt: true,
        deletionRequestedAt: true,
        deletedAt: true,
      },
    });
  },

  async transitionAccountLifecycle(input): Promise<AccountStatusView | null> {
    const now = new Date();
    return prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id: input.userId },
        select: { id: true, accountStatus: true },
      });
      if (!existing) {
        return null;
      }

      const updated = await tx.user.update({
        where: { id: input.userId },
        data: {
          accountStatus: input.nextStatus,
          isActive: false,
          ...(input.nextStatus === AccountStatus.DEACTIVATED ? { deactivatedAt: now } : {}),
          ...(input.nextStatus === AccountStatus.PENDING_DELETION
            ? { deletionRequestedAt: now }
            : {}),
        },
        select: {
          id: true,
          accountStatus: true,
          isActive: true,
          deactivatedAt: true,
          deletionRequestedAt: true,
          deletedAt: true,
        },
      });

      await tx.session.deleteMany({ where: { userId: input.userId } });

      await recordAuditLog(
        {
          actorId: input.userId,
          action: input.action,
          entityType: 'User',
          entityId: input.userId,
          metadata: {
            previousStatus: existing.accountStatus,
            nextStatus: input.nextStatus,
            ...(input.reason ? { reason: input.reason } : {}),
          },
          requestId: input.requestId ?? null,
          ipAddress: input.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  },

  async listSessions(userId: string, currentSessionId: string): Promise<UserSessionView[]> {
    const sessions = await prisma.session.findMany({
      where: {
        userId,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    return sessions.map((session) => ({
      id: session.id,
      ipAddress: session.ipAddress,
      userAgent: session.userAgent,
      expiresAt: session.expiresAt,
      createdAt: session.createdAt,
      isCurrent: session.id === currentSessionId,
    }));
  },

  async revokeOwnedSession(input): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      const result = await tx.session.deleteMany({
        where: {
          id: input.sessionId,
          userId: input.userId,
        },
      });

      if (result.count === 0) {
        return false;
      }

      await recordAuditLog(
        {
          actorId: input.userId,
          action: 'SESSION_REVOKED',
          entityType: 'Session',
          entityId: input.sessionId,
          requestId: input.requestId ?? null,
          ipAddress: input.ipAddress ?? null,
        },
        tx,
      );

      return true;
    });
  },
};
