import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAdminAction } from '../../shared/utils/audit-log.js';
import type { AdminActor } from '../admin/admin.service.js';
import {
  criticalLimitsMetadataSchema,
  type UpsertFeatureFlagBody,
} from './feature-flags.schema.js';

const CACHE_TTL_MS = 5_000;

interface CachedFlagState {
  enabled: boolean;
  expiresAtMs: number;
}

const CRITICAL_CONFIG_KEYS = new Set([
  'MAINTENANCE_MODE',
  'OPERATIONAL_LIMITS',
  'RATE_LIMIT_CONFIG',
  'NOTIFICATION_CHANNELS',
  'PROVIDER_ENABLEMENT',
]);

export class FeatureFlagsService {
  private readonly cache = new Map<string, CachedFlagState>();

  invalidateCache(key?: string): void {
    if (key) {
      this.cache.delete(key);
    } else {
      this.cache.clear();
    }
  }

  async listFlags() {
    return prisma.featureFlag.findMany({
      orderBy: { key: 'asc' },
    });
  }

  async getFlag(key: string) {
    const flag = await prisma.featureFlag.findUnique({ where: { key } });
    if (!flag) {
      throw new NotFoundError(`Feature flag "${key}" not found`, 'FEATURE_FLAG_NOT_FOUND');
    }
    return flag;
  }

  async isFlagEnabled(key: string): Promise<boolean> {
    const cached = this.cache.get(key);
    const now = Date.now();
    if (cached && cached.expiresAtMs > now) {
      return cached.enabled;
    }

    if (process.env['NODE_ENV'] === 'test' && process.env['RUN_POSTGIS_TESTS'] !== 'true') {
      return false;
    }

    let timeoutHandle: NodeJS.Timeout | undefined;
    try {
      const flag = await Promise.race([
        prisma.featureFlag.findUnique({
          where: { key },
          select: { enabled: true, rolloutPercentage: true },
        }),
        new Promise<null>((resolve) => {
          timeoutHandle = setTimeout(() => {
            resolve(null);
          }, 150);
          timeoutHandle.unref();
        }),
      ]);
      const enabled = Boolean(flag?.enabled && flag.rolloutPercentage > 0);
      this.cache.set(key, { enabled, expiresAtMs: Date.now() + CACHE_TTL_MS });
      return enabled;
    } catch {
      this.cache.set(key, { enabled: false, expiresAtMs: Date.now() + CACHE_TTL_MS });
      return false;
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }

  async upsertFlag(actor: AdminActor, key: string, input: UpsertFeatureFlagBody) {
    if (CRITICAL_CONFIG_KEYS.has(key) && input.metadata) {
      const parsed = criticalLimitsMetadataSchema.safeParse(input.metadata);
      if (!parsed.success) {
        throw new BadRequestError(
          'Invalid operational configuration metadata for critical feature flag',
        );
      }
    }

    const before = await prisma.featureFlag.findUnique({ where: { key } });

    const updated = await prisma.$transaction(async (tx) => {
      const flag = await tx.featureFlag.upsert({
        where: { key },
        create: {
          key,
          description: input.description,
          enabled: input.enabled,
          rolloutPercentage: input.rolloutPercentage,
          ...(input.metadata ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
          updatedByUserId: actor.userId,
        },
        update: {
          description: input.description,
          enabled: input.enabled,
          rolloutPercentage: input.rolloutPercentage,
          ...(input.metadata ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
          updatedByUserId: actor.userId,
        },
      });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'feature_flag.updated',
          targetType: 'FeatureFlag',
          targetId: key,
          reason: input.reason,
          beforeState: before
            ? {
                enabled: before.enabled,
                rolloutPercentage: before.rolloutPercentage,
                metadata: before.metadata,
              }
            : null,
          afterState: {
            enabled: flag.enabled,
            rolloutPercentage: flag.rolloutPercentage,
            metadata: flag.metadata,
          },
          requestId: actor.requestId ?? null,
          ipAddress: actor.ipAddress ?? null,
        },
        tx,
      );

      return flag;
    });

    this.invalidateCache(key);
    return updated;
  }
}

export const featureFlagsService = new FeatureFlagsService();
