import { checkDatabaseHealth, pgPool, prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { providerStatusSummary } from '../../config/providers.js';
import { checkRedisHealth, redisClient } from '../../config/redis.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { ALL_QUEUE_NAMES, type QueueName } from '../../jobs/queues/queue-names.js';
import { queueRegistry } from '../../jobs/queues/queue-registry.js';
import { sanitizeSecurityMetadata } from '../security-operations/security-operations.service.js';
import { metricsRegistry } from './metrics.registry.js';

const WORKER_HEARTBEAT_PREFIX = 'ishaara:ops:worker:heartbeat:';

export async function publishWorkerHeartbeat(role: string = env.PROCESS_ROLE): Promise<string> {
  const timestamp = new Date().toISOString();
  metricsRegistry.setLastWorkerHeartbeat(timestamp);

  if (redisClient.status === 'ready') {
    const key = `${WORKER_HEARTBEAT_PREFIX}${process.pid}`;
    const payload = JSON.stringify({
      pid: process.pid,
      role,
      timestamp,
      uptimeSeconds: Math.round(process.uptime()),
    });
    await redisClient.set(
      key,
      payload,
      'EX',
      Math.max(env.WORKER_HEARTBEAT_INTERVAL_SECONDS * 3, 90),
    );
  }

  return timestamp;
}

export class OperationalMonitoringService {
  private async readWorkerHeartbeats(): Promise<Array<Record<string, unknown>>> {
    if (redisClient.status !== 'ready') {
      return [];
    }

    const keys = await redisClient.keys(`${WORKER_HEARTBEAT_PREFIX}*`);
    if (keys.length === 0) {
      return [];
    }

    const values = await redisClient.mget(keys);
    return values
      .filter((v): v is string => typeof v === 'string')
      .map((raw) => {
        try {
          return JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return { raw: 'invalid' };
        }
      });
  }

  private async readQueueMetrics(): Promise<Record<string, Record<string, number>>> {
    const result: Record<string, Record<string, number>> = {};

    for (const queueName of ALL_QUEUE_NAMES) {
      try {
        const queue = queueRegistry.getQueue(queueName);
        const counts = await queue.getJobCounts(
          'waiting',
          'active',
          'completed',
          'failed',
          'delayed',
        );
        result[queueName] = counts;
      } catch {
        result[queueName] = { uninitialized: 1 };
      }
    }

    return result;
  }

  async getOperationalMetrics() {
    const [dbHealth, redisHealth, queueMetrics, workerHeartbeats, webhookDbCounts] =
      await Promise.all([
        checkDatabaseHealth(),
        checkRedisHealth(),
        this.readQueueMetrics(),
        this.readWorkerHeartbeats(),
        prisma.paymentWebhookEvent.groupBy({
          by: ['status'],
          _count: { id: true },
        }),
      ]);

    return {
      timestamp: new Date().toISOString(),
      processRole: env.PROCESS_ROLE,
      uptimeSeconds: Math.round(process.uptime()),
      dependencies: {
        postgres: dbHealth,
        pgPool: {
          totalCount: pgPool.totalCount,
          idleCount: pgPool.idleCount,
          waitingCount: pgPool.waitingCount,
        },
        redis: redisHealth,
      },
      httpAndRealtime: metricsRegistry.getHttpSummary(),
      paymentWebhookDatabaseCounts: Object.fromEntries(
        webhookDbCounts.map((w) => [w.status, w._count.id]),
      ),
      queues: queueMetrics,
      workerHeartbeats,
      providers: providerStatusSummary,
    };
  }

  async listFailedJobs(params: { queueName?: string; limit: number }) {
    const targets: readonly QueueName[] = params.queueName
      ? [params.queueName as QueueName]
      : ALL_QUEUE_NAMES;

    const failedJobs: Array<{
      queueName: string;
      id: string | undefined;
      name: string;
      attemptsMade: number;
      failedReason: string;
      timestamp: number;
      data: unknown;
    }> = [];

    for (const queueName of targets) {
      try {
        const queue = queueRegistry.getQueue(queueName);
        const jobs = await queue.getFailed(0, params.limit - 1);
        for (const job of jobs) {
          failedJobs.push({
            queueName,
            id: job.id,
            name: job.name,
            attemptsMade: job.attemptsMade,
            failedReason: job.failedReason,
            timestamp: job.timestamp,
            data: sanitizeSecurityMetadata(job.data),
          });
        }
      } catch {
        // Queue not initialized (e.g., offline unit test environment)
      }
    }

    return failedJobs.slice(0, params.limit);
  }

  async recordOperationalSnapshot() {
    const metrics = await this.getOperationalMetrics();
    const now = new Date();
    const windowStart = new Date(now.getTime() - 60_000);

    return prisma.operationalMetricSnapshot.create({
      data: {
        serviceRole: env.PROCESS_ROLE,
        windowStart,
        windowEnd: now,
        requestCount: metrics.httpAndRealtime.requestCount,
        errorCount: metrics.httpAndRealtime.error5xxCount,
        avgLatencyMs: metrics.httpAndRealtime.avgLatencyMs,
        p95LatencyMs: metrics.httpAndRealtime.p95LatencyMs,
        activeSockets: metrics.httpAndRealtime.activeSockets,
        queueDepthSummary: metrics.queues,
        workerHeartbeats: metrics.workerHeartbeats as Prisma.InputJsonValue,
        providerHealth: metrics.providers,
      },
    });
  }

  async listSnapshots(limit: number) {
    return prisma.operationalMetricSnapshot.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }
}

export const operationalMonitoringService = new OperationalMonitoringService();
