import type { AuthenticatedUser } from '../../auth/session.service.js';
import { AccountStatus } from '../../generated/prisma/enums.js';
import { enqueueEmailJob } from '../../jobs/producers/phase2-jobs.js';
import { resolvePlatformAuthForUser } from '../../middleware/platform-permission.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { prismaUsersRepository, type UsersRepository } from './users.repository.js';
import type { UpdateMyProfileInput } from './users.schema.js';
import type { AccountStatusView, UserProfileView, UserSessionView } from './users.types.js';

export class UsersService {
  constructor(private readonly repo: UsersRepository = prismaUsersRepository) {}

  private async enrichPlatformAuthorization(
    profile: UserProfileView,
    authUser?: Pick<
      AuthenticatedUser,
      'isPlatformReviewer' | 'platformRoles' | 'platformPermissions'
    >,
  ): Promise<UserProfileView> {
    const isPlatformReviewer = profile.isPlatformReviewer ?? authUser?.isPlatformReviewer ?? false;
    const platformAuth = await resolvePlatformAuthForUser({
      userId: profile.id,
      isPlatformReviewer,
      ...(authUser?.platformRoles ? { preloadedRoles: authUser.platformRoles } : {}),
      ...(authUser?.platformPermissions
        ? { preloadedPermissions: authUser.platformPermissions }
        : {}),
    });

    return {
      ...profile,
      isPlatformReviewer,
      platformRoles: platformAuth.roles,
      platformPermissions: Array.from(platformAuth.permissions),
    };
  }

  async getMyProfile(
    userId: string,
    authUser?: Pick<
      AuthenticatedUser,
      'isPlatformReviewer' | 'platformRoles' | 'platformPermissions'
    >,
  ): Promise<UserProfileView> {
    const profile = await this.repo.findProfileById(userId);
    if (!profile) {
      throw new NotFoundError('User account not found', 'USER_NOT_FOUND');
    }
    return this.enrichPlatformAuthorization(profile, authUser);
  }

  async updateMyProfile(
    userId: string,
    input: UpdateMyProfileInput,
    authUser?: Pick<
      AuthenticatedUser,
      'isPlatformReviewer' | 'platformRoles' | 'platformPermissions'
    >,
  ): Promise<UserProfileView> {
    const updated = await this.repo.updateSelfProfile(userId, input);
    if (!updated) {
      throw new NotFoundError('User account not found', 'USER_NOT_FOUND');
    }
    return this.enrichPlatformAuthorization(updated, authUser);
  }

  async getMyAccountStatus(userId: string): Promise<AccountStatusView> {
    const status = await this.repo.findAccountStatus(userId);
    if (!status) {
      throw new NotFoundError('User account not found', 'USER_NOT_FOUND');
    }
    return status;
  }

  async deactivateMyAccount(params: {
    userId: string;
    email: string;
    reason?: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AccountStatusView> {
    const updated = await this.repo.transitionAccountLifecycle({
      userId: params.userId,
      nextStatus: AccountStatus.DEACTIVATED,
      action: 'USER_DEACTIVATED',
      ...(params.reason ? { reason: params.reason } : {}),
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });

    if (!updated) {
      throw new NotFoundError('User account not found', 'USER_NOT_FOUND');
    }

    await enqueueEmailJob({
      idempotencyKey: `deactivate-${params.userId}-${updated.deactivatedAt?.toISOString() ?? 'now'}`,
      to: params.email,
      subject: 'Your ISHAARA account has been deactivated',
      text: 'Your ISHAARA account has been deactivated and all active sessions were revoked.',
      category: 'ACCOUNT_LIFECYCLE',
    });

    return updated;
  }

  async requestAccountDeletion(params: {
    userId: string;
    email: string;
    reason?: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AccountStatusView> {
    const updated = await this.repo.transitionAccountLifecycle({
      userId: params.userId,
      nextStatus: AccountStatus.PENDING_DELETION,
      action: 'USER_DELETION_REQUESTED',
      ...(params.reason ? { reason: params.reason } : {}),
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });

    if (!updated) {
      throw new NotFoundError('User account not found', 'USER_NOT_FOUND');
    }

    await enqueueEmailJob({
      idempotencyKey: `deletion-${params.userId}-${updated.deletionRequestedAt?.toISOString() ?? 'now'}`,
      to: params.email,
      subject: 'ISHAARA account deletion request received',
      text: 'We have received your request to delete your ISHAARA account and revoked all active sessions.',
      category: 'ACCOUNT_LIFECYCLE',
    });

    return updated;
  }

  async listMySessions(userId: string, currentSessionId: string): Promise<UserSessionView[]> {
    return this.repo.listSessions(userId, currentSessionId);
  }

  async revokeMySession(params: {
    userId: string;
    sessionId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<{ revoked: true; sessionId: string }> {
    const revoked = await this.repo.revokeOwnedSession(params);
    if (!revoked) {
      throw new NotFoundError('Session not found', 'SESSION_NOT_FOUND');
    }
    return { revoked: true, sessionId: params.sessionId };
  }
}

export const usersService = new UsersService();
