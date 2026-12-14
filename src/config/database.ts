import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { env } from './env.js';
import { logger } from './logger.js';

export const databaseReliabilityConfig = {
  poolMax: env.DB_POOL_MAX,
  poolIdleTimeoutMs: env.DB_POOL_IDLE_TIMEOUT_MS,
  poolConnectionTimeoutMs: env.DB_POOL_CONNECTION_TIMEOUT_MS,
  statementTimeoutMs: env.DB_STATEMENT_TIMEOUT_MS,
  queryTimeoutMs: env.DB_QUERY_TIMEOUT_MS,
  transactionTimeoutMs: env.DB_TRANSACTION_TIMEOUT_MS,
  transactionMaxWaitMs: env.DB_TRANSACTION_MAX_WAIT_MS,
  lockTimeoutMs: env.DB_LOCK_TIMEOUT_MS,
  usesUnpooledMigrationUrl: Boolean(
    env.DATABASE_URL_UNPOOLED && env.DATABASE_URL_UNPOOLED !== env.DATABASE_URL,
  ),
} as const;

export const pgPool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: databaseReliabilityConfig.poolMax,
  idleTimeoutMillis: databaseReliabilityConfig.poolIdleTimeoutMs,
  connectionTimeoutMillis: databaseReliabilityConfig.poolConnectionTimeoutMs,
  query_timeout: databaseReliabilityConfig.queryTimeoutMs,
  statement_timeout: databaseReliabilityConfig.statementTimeoutMs,
});

pgPool.on('error', (error: Error) => {
  logger.error({ err: error }, 'Unexpected PostgreSQL pool error');
});

const adapter = new PrismaPg(pgPool);

export const prisma = new PrismaClient({
  adapter,
  transactionOptions: {
    maxWait: databaseReliabilityConfig.transactionMaxWaitMs,
    timeout: databaseReliabilityConfig.transactionTimeoutMs,
  },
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

export type PrismaTransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function runWithBoundedTransaction<T>(
  fn: (tx: PrismaTransactionClient) => Promise<T>,
  options: {
    maxWaitMs?: number;
    timeoutMs?: number;
    statementTimeoutMs?: number;
    lockTimeoutMs?: number;
  } = {},
): Promise<T> {
  const maxWait = options.maxWaitMs ?? databaseReliabilityConfig.transactionMaxWaitMs;
  const timeout = options.timeoutMs ?? databaseReliabilityConfig.transactionTimeoutMs;

  return prisma.$transaction(
    async (tx) => {
      if (options.statementTimeoutMs !== undefined) {
        const safeStmtMs = Math.max(100, Math.min(Math.trunc(options.statementTimeoutMs), 120_000));
        await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${safeStmtMs}`);
      }
      if (options.lockTimeoutMs !== undefined) {
        const safeLockMs = Math.max(100, Math.min(Math.trunc(options.lockTimeoutMs), 60_000));
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = ${safeLockMs}`);
      }
      return fn(tx);
    },
    { maxWait, timeout },
  );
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

export async function checkDatabaseHealth(
  timeoutMs = Math.min(databaseReliabilityConfig.queryTimeoutMs, 3_000),
): Promise<DependencyHealthResult> {
  const start = performance.now();
  let timeoutHandle: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`PostgreSQL health probe timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    await Promise.race([prisma.$queryRaw`SELECT 1`, timeoutPromise]);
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
  } finally {
    clearTimeout(timeoutHandle);
  }
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
  await pgPool.end();
  logger.info('PostgreSQL connection pool closed');
}
