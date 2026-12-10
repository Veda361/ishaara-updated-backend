import { Redis, type RedisOptions } from 'ioredis';
import type { DependencyHealthResult } from './database.js';
import { env } from './env.js';
import { logger } from './logger.js';

export function buildRedisOptions(overrides: RedisOptions = {}): RedisOptions {
  return {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy(times: number): number | null {
      if (times > 20) {
        logger.error({ attempts: times }, 'Redis retry limit reached');
        return null;
      }
      const delayMs = Math.min(times * 200, 5_000);
      return delayMs;
    },
    ...overrides,
  };
}

export function createRedisClient(name: string, overrides: RedisOptions = {}): Redis {
  const client = new Redis(env.REDIS_URL, buildRedisOptions(overrides));

  client.on('connect', () => {
    logger.info({ client: name }, 'Redis TCP connection opened');
  });

  client.on('ready', () => {
    logger.info({ client: name }, 'Redis client ready');
  });

  client.on('error', (error: Error) => {
    logger.error({ err: error, client: name }, 'Redis client error');
  });

  client.on('close', () => {
    logger.warn({ client: name }, 'Redis connection closed');
  });

  return client;
}

export const redisClient = createRedisClient('primary', {
  maxRetriesPerRequest: 3,
});

export async function connectRedis(): Promise<void> {
  if (redisClient.status === 'wait') {
    await redisClient.connect();
  }
  await redisClient.ping();
  logger.info('Redis connection verified');
}

export async function checkRedisHealth(): Promise<DependencyHealthResult> {
  const start = performance.now();
  try {
    if (redisClient.status === 'wait') {
      await redisClient.connect();
    }
    await redisClient.ping();
    return {
      status: 'up',
      latencyMs: Math.round(performance.now() - start),
    };
  } catch (error) {
    logger.error({ err: error }, 'Redis readiness check failed');
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - start),
      message: error instanceof Error ? error.message : 'Redis connection error',
    };
  }
}

export async function disconnectRedis(): Promise<void> {
  if (redisClient.status !== 'end') {
    await redisClient.quit().catch(() => {
      redisClient.disconnect();
    });
  }
  logger.info('Primary Redis client disconnected');
}

