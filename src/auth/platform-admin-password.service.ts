import { createHash } from 'node:crypto';
import { verifyPassword } from 'better-auth/crypto';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { redisClient } from '../config/redis.js';
import { AccountStatus, PlatformRole } from '../generated/prisma/enums.js';
import {
  ForbiddenError,
  RateLimitError,
  UnauthorizedError,
} from '../shared/errors/app-error.js';
import { recordAuditLog } from '../shared/utils/audit-log.js';
import { resolveEffectivePlatformPermissions } from './permissions/platform-permissions.js';

const SCRYPT_HASH_REGEX = /^[0-9a-f]{32}:[0-9a-f]{128}$/i;
const DUMMY_SCRYPT_HASH = `${'0'.repeat(32)}:${'0'.repeat(128)}`;
const ACCOUNT_THROTTLE_MAX_FAILURES = 5;
const ACCOUNT_THROTTLE_WINDOW_SECONDS = 15 * 60;

export interface PlatformAdminUserRecord {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  phoneNumber: string | null;
  phoneNumberVerified: boolean;
  globalRole: string;
  accountStatus: AccountStatus;
  isActive: boolean;
  isPlatformReviewer: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlatformAdminRoleRecord {
  role: PlatformRole;
  permissions: string[];
}

export interface AccountThrottleStore {
  getFailureCount(key: string): Promise<number>;
  incrementFailure(key: string, ttlSeconds: number): Promise<number>;
  clearFailures(key: string): Promise<void>;
}

const inMemoryFailures = new Map<string, { count: number; expiresAtMs: number }>();

export function resetPlatformAdminAccountThrottleForTests(): void {
  inMemoryFailures.clear();
}

const inMemoryThrottleStore: AccountThrottleStore = {
  getFailureCount(key: string): Promise<number> {
    const entry = inMemoryFailures.get(key);
    if (!entry) {
      return Promise.resolve(0);
    }
    if (entry.expiresAtMs <= Date.now()) {
      inMemoryFailures.delete(key);
      return Promise.resolve(0);
    }
    return Promise.resolve(entry.count);
  },

  incrementFailure(key: string, ttlSeconds: number): Promise<number> {
    const now = Date.now();
    const existing = inMemoryFailures.get(key);
    if (!existing || existing.expiresAtMs <= now) {
      inMemoryFailures.set(key, { count: 1, expiresAtMs: now + ttlSeconds * 1000 });
      return Promise.resolve(1);
    }
    existing.count += 1;
    return Promise.resolve(existing.count);
  },

  clearFailures(key: string): Promise<void> {
    inMemoryFailures.delete(key);
    return Promise.resolve();
  },
};

const defaultThrottleStore: AccountThrottleStore = {
  async getFailureCount(key: string): Promise<number> {
    if (redisClient.status !== 'ready') {
      return inMemoryThrottleStore.getFailureCount(key);
    }
    const raw = await redisClient.get(key);
    const parsed = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  },

  async incrementFailure(key: string, ttlSeconds: number): Promise<number> {
    if (redisClient.status !== 'ready') {
      return inMemoryThrottleStore.incrementFailure(key, ttlSeconds);
    }
    const count = await redisClient.incr(key);
    if (count === 1) {
      await redisClient.expire(key, ttlSeconds);
    }
    return count;
  },

  async clearFailures(key: string): Promise<void> {
    if (redisClient.status !== 'ready') {
      await inMemoryThrottleStore.clearFailures(key);
      return;
    }
    await redisClient.del(key);
  },
};

function hashIdentifierForAudit(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export interface AuthenticatePlatformAdminInput {
  password: string;
  email?: string;
  ipAddress?: string | null;
  requestId?: string | null;
}

export interface SafePlatformAdminUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  phoneNumber: string | null;
  phoneNumberVerified: boolean;
  globalRole: string;
  accountStatus: AccountStatus;
  isActive: boolean;
  isPlatformReviewer: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthenticatePlatformAdminResult {
  user: SafePlatformAdminUser;
  roles: PlatformRole[];
  permissions: string[];
  credentialSource: 'env_hash';
}

export interface PlatformAdminPasswordServiceDeps {
  getEnvironment?: () => 'development' | 'test' | 'production';
  isEnabled?: () => boolean;
  getPasswordHash?: () => string | undefined;
  getConfiguredAdminEmail?: () => string | undefined;
  findUserByEmail?: (normalizedEmail: string) => Promise<PlatformAdminUserRecord | null>;
  findActiveRoleAssignments?: (userId: string) => Promise<PlatformAdminRoleRecord[]>;
  throttleStore?: AccountThrottleStore;
  auditLog?: typeof recordAuditLog;
  verifyScryptPassword?: (params: { hash: string; password: string }) => Promise<boolean>;
}

export class PlatformAdminPasswordService {
  private readonly getEnvironment: () => 'development' | 'test' | 'production';
  private readonly isEnabled: () => boolean;
  private readonly getPasswordHash: () => string | undefined;
  private readonly getConfiguredAdminEmail: () => string | undefined;
  private readonly findUserByEmail: (
    normalizedEmail: string,
  ) => Promise<PlatformAdminUserRecord | null>;
  private readonly findActiveRoleAssignments: (userId: string) => Promise<PlatformAdminRoleRecord[]>;
  private readonly throttleStore: AccountThrottleStore;
  private readonly auditLog: typeof recordAuditLog;
  private readonly verifyScryptPassword: (params: {
    hash: string;
    password: string;
  }) => Promise<boolean>;

  constructor(deps: PlatformAdminPasswordServiceDeps = {}) {
    this.getEnvironment = deps.getEnvironment ?? (() => env.NODE_ENV);
    this.isEnabled = deps.isEnabled ?? (() => env.PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED);
    this.getPasswordHash = deps.getPasswordHash ?? (() => env.PLATFORM_ADMIN_PASSWORD_HASH);
    this.getConfiguredAdminEmail =
      deps.getConfiguredAdminEmail ?? (() => env.PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL);
    this.findUserByEmail =
      deps.findUserByEmail ??
      (async (normalizedEmail) =>
        prisma.user.findFirst({
          where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
          select: {
            id: true,
            name: true,
            email: true,
            emailVerified: true,
            image: true,
            phoneNumber: true,
            phoneNumberVerified: true,
            globalRole: true,
            accountStatus: true,
            isActive: true,
            isPlatformReviewer: true,
            deletedAt: true,
            createdAt: true,
            updatedAt: true,
          },
        }));
    this.findActiveRoleAssignments =
      deps.findActiveRoleAssignments ??
      (async (userId) => {
        const now = new Date();
        return prisma.adminRoleAssignment.findMany({
          where: {
            userId,
            isActive: true,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          select: { role: true, permissions: true },
        });
      });
    this.throttleStore = deps.throttleStore ?? defaultThrottleStore;
    this.auditLog = deps.auditLog ?? recordAuditLog;
    this.verifyScryptPassword = deps.verifyScryptPassword ?? verifyPassword;
  }

  private async safeRecordAudit(input: Parameters<typeof recordAuditLog>[0]): Promise<void> {
    try {
      await this.auditLog(input);
    } catch (error) {
      logger.warn(
        { err: error, action: input.action, requestId: input.requestId },
        'Failed to persist platform admin login audit event',
      );
    }
  }

  async authenticate(
    input: AuthenticatePlatformAdminInput,
  ): Promise<AuthenticatePlatformAdminResult> {
    const configuredEmailRaw = this.getConfiguredAdminEmail()?.trim().toLowerCase() ?? '';
    const requestedEmail = input.email?.trim().toLowerCase();
    const targetEmail = configuredEmailRaw || requestedEmail || 'platform-admin-unconfigured';
    const emailHash = hashIdentifierForAudit(targetEmail);
    const throttleKey = `ishaara:rl:admin-login:acct:${emailHash}`;

    if (this.getEnvironment() === 'production') {
      logger.warn(
        { requestId: input.requestId, ipAddress: input.ipAddress ?? null },
        'Rejected temporary platform admin password login in production',
      );
      await this.safeRecordAudit({
        action: 'platform_admin.password_auth.rejected_production',
        entityType: 'PlatformAdminAuth',
        entityId: emailHash,
        metadata: { reason: 'PRODUCTION_FORBIDDEN', emailHash },
        ipAddress: input.ipAddress ?? null,
        requestId: input.requestId ?? null,
      });
      throw new ForbiddenError(
        'Temporary password authentication is strictly forbidden in production',
        'PLATFORM_ADMIN_PASSWORD_AUTH_FORBIDDEN_IN_PRODUCTION',
      );
    }

    if (!this.isEnabled()) {
      await this.safeRecordAudit({
        action: 'platform_admin.password_auth.rejected_disabled',
        entityType: 'PlatformAdminAuth',
        entityId: emailHash,
        metadata: { reason: 'FEATURE_DISABLED', emailHash },
        ipAddress: input.ipAddress ?? null,
        requestId: input.requestId ?? null,
      });
      throw new ForbiddenError(
        'Platform admin password authentication is disabled',
        'PLATFORM_ADMIN_PASSWORD_AUTH_DISABLED',
      );
    }

    const currentFailures = await this.throttleStore.getFailureCount(throttleKey);
    if (currentFailures >= ACCOUNT_THROTTLE_MAX_FAILURES) {
      logger.warn(
        { emailHash, requestId: input.requestId, ipAddress: input.ipAddress ?? null },
        'Platform admin password login throttled at account level',
      );
      await this.safeRecordAudit({
        action: 'platform_admin.password_auth.throttled',
        entityType: 'PlatformAdminAuth',
        entityId: emailHash,
        metadata: { reason: 'ACCOUNT_THROTTLED', emailHash },
        ipAddress: input.ipAddress ?? null,
        requestId: input.requestId ?? null,
      });
      throw new RateLimitError(
        'Too many failed login attempts, please try again later',
        'RATE_LIMIT_EXCEEDED',
      );
    }

    const configuredHash = this.getPasswordHash();
    const validConfiguredHash =
      configuredHash && SCRYPT_HASH_REGEX.test(configuredHash) ? configuredHash : null;

    // Verify exclusively against the server-configured scrypt hash in constant time.
    const passwordMatched = validConfiguredHash
      ? await this.verifyScryptPassword({ hash: validConfiguredHash, password: input.password })
      : await this.verifyScryptPassword({ hash: DUMMY_SCRYPT_HASH, password: input.password }).then(
          () => false,
        );

    const emailMismatch = Boolean(requestedEmail && requestedEmail !== configuredEmailRaw);

    if (!configuredEmailRaw || !validConfiguredHash || !passwordMatched || emailMismatch) {
      await this.throttleStore.incrementFailure(throttleKey, ACCOUNT_THROTTLE_WINDOW_SECONDS);
      logger.warn(
        {
          httpStatus: 401,
          emailHash,
          requestId: input.requestId,
          ipAddress: input.ipAddress ?? null,
        },
        'Platform admin password login failed',
      );
      await this.safeRecordAudit({
        action: 'platform_admin.password_auth.failed',
        entityType: 'PlatformAdminAuth',
        entityId: emailHash,
        metadata: { reason: 'INVALID_CREDENTIALS', emailHash },
        ipAddress: input.ipAddress ?? null,
        requestId: input.requestId ?? null,
      });
      throw new UnauthorizedError('Invalid password', 'INVALID_CREDENTIALS');
    }

    const user = await this.findUserByEmail(configuredEmailRaw);
    if (!user) {
      await this.throttleStore.incrementFailure(throttleKey, ACCOUNT_THROTTLE_WINDOW_SECONDS);
      logger.warn(
        {
          httpStatus: 401,
          emailHash,
          requestId: input.requestId,
          ipAddress: input.ipAddress ?? null,
        },
        'Configured admin account does not exist',
      );
      await this.safeRecordAudit({
        action: 'platform_admin.password_auth.failed',
        entityType: 'PlatformAdminAuth',
        entityId: emailHash,
        metadata: { reason: 'ADMIN_ACCOUNT_NOT_FOUND', emailHash },
        ipAddress: input.ipAddress ?? null,
        requestId: input.requestId ?? null,
      });
      throw new UnauthorizedError('Invalid password', 'INVALID_CREDENTIALS');
    }

    if (
      !user.isActive ||
      user.accountStatus !== AccountStatus.ACTIVE ||
      user.deletedAt !== null
    ) {
      await this.throttleStore.incrementFailure(throttleKey, ACCOUNT_THROTTLE_WINDOW_SECONDS);
      logger.warn(
        {
          httpStatus: 403,
          userId: user.id,
          accountStatus: user.accountStatus,
          requestId: input.requestId,
        },
        'Admin account inactive',
      );
      await this.safeRecordAudit({
        actorId: user.id,
        action: 'platform_admin.password_auth.failed',
        entityType: 'User',
        entityId: user.id,
        metadata: { reason: 'ACCOUNT_INACTIVE', accountStatus: user.accountStatus },
        ipAddress: input.ipAddress ?? null,
        requestId: input.requestId ?? null,
      });
      throw new ForbiddenError('User account is inactive or suspended', 'ACCOUNT_INACTIVE');
    }

    const assignments = await this.findActiveRoleAssignments(user.id);
    const roles = assignments.map((assignment) => assignment.role);
    const hasPlatformAdminRole = roles.includes(PlatformRole.PLATFORM_ADMIN);
    const effectivePermissions = resolveEffectivePlatformPermissions(
      assignments,
      user.isPlatformReviewer,
    );
    const hasRequiredPermissions =
      effectivePermissions.has('platform:overview:read') &&
      effectivePermissions.has('platform:verification:review');

    if (!hasPlatformAdminRole || !hasRequiredPermissions) {
      await this.throttleStore.incrementFailure(throttleKey, ACCOUNT_THROTTLE_WINDOW_SECONDS);
      logger.warn(
        {
          httpStatus: 403,
          userId: user.id,
          roles,
          requestId: input.requestId,
        },
        'Admin role or permissions missing',
      );
      await this.safeRecordAudit({
        actorId: user.id,
        action: 'platform_admin.password_auth.failed',
        entityType: 'User',
        entityId: user.id,
        metadata: { reason: 'PLATFORM_ADMIN_REQUIRED', roles },
        ipAddress: input.ipAddress ?? null,
        requestId: input.requestId ?? null,
      });
      throw new ForbiddenError(
        'Platform administrator authorization is required',
        'PLATFORM_ADMIN_REQUIRED',
      );
    }

    await this.throttleStore.clearFailures(throttleKey);

    const safeUser: SafePlatformAdminUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      image: user.image,
      phoneNumber: user.phoneNumber,
      phoneNumberVerified: user.phoneNumberVerified,
      globalRole: user.globalRole,
      accountStatus: user.accountStatus,
      isActive: user.isActive,
      isPlatformReviewer: user.isPlatformReviewer,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };

    return {
      user: safeUser,
      roles,
      permissions: Array.from(effectivePermissions),
      credentialSource: 'env_hash',
    };
  }

  async recordLoginSuccess(params: {
    userId: string;
    sessionId: string;
    roles: PlatformRole[];
    credentialSource: 'env_hash';
    ipAddress?: string | null;
    requestId?: string | null;
  }): Promise<void> {
    logger.info(
      {
        userId: params.userId,
        sessionId: params.sessionId,
        roles: params.roles,
        credentialSource: params.credentialSource,
        requestId: params.requestId,
      },
      'Platform admin temporary password login succeeded',
    );
    await this.safeRecordAudit({
      actorId: params.userId,
      action: 'platform_admin.password_auth.succeeded',
      entityType: 'Session',
      entityId: params.sessionId,
      metadata: {
        authMethod: 'temporary_password',
        credentialSource: params.credentialSource,
        roles: params.roles,
      },
      ipAddress: params.ipAddress ?? null,
      requestId: params.requestId ?? null,
    });
  }
}

export const platformAdminPasswordService = new PlatformAdminPasswordService();
