import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { env } from './env.js';
import { logger } from './logger.js';

export const pgPool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pgPool.on('error', (error: Error) => {
  logger.error({ err: error }, 'Unexpected PostgreSQL pool error');
});

const adapter = new PrismaPg(pgPool);

export const prisma = new PrismaClient({
  adapter,
  log:
    env.NODE_ENV === 'development'
      ? [
          { emit: 'event', level: 'warn' },
          { emit: 'event', level: 'error' },
        ]
      : [{ emit: 'event', level: 'error' }],
});

prisma.$on('error', (event) => {
  logger.error({ target: event.target, message: event.message }, 'Prisma client error');
});

if (env.NODE_ENV === 'development') {
  prisma.$on('warn', (event) => {
    logger.warn({ target: event.target, message: event.message }, 'Prisma client warning');
  });
}

export interface DependencyHealthResult {
  status: 'up' | 'down';
  latencyMs?: number;
  message?: string;
}

export async function connectDatabase(): Promise<void> {
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  logger.info('PostgreSQL connection established via Prisma');
}

export async function checkDatabaseHealth(): Promise<DependencyHealthResult> {
  const start = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return {
      status: 'up',
      latencyMs: Math.round(performance.now() - start),
    };
  } catch (error) {
    logger.error({ err: error }, 'PostgreSQL readiness check failed');
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - start),
      message: error instanceof Error ? error.message : 'Database connection error',
    };
  }
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
  await pgPool.end();
  logger.info('PostgreSQL connection pool closed');
}

