import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import {
  classifyDatabaseError,
  normalizeNeonSslConnectionString,
  parseSafeDatabaseTarget,
  type DatabaseErrorCategory,
} from './db-diagnostics.js';
import { env } from './env.js';
import { logger } from './logger.js';

const runtimeConnectionString = normalizeNeonSslConnectionString(env.DATABASE_URL);
const runtimeTarget = (() => {
  try {
    return parseSafeDatabaseTarget(runtimeConnectionString);
  } catch {
    return null;
  }
})();

export const databaseReliabilityConfig = {
  poolMax: env.DB_POOL_MAX,
  poolIdleTimeoutMs: env.DB_POOL_IDLE_TIMEOUT_MS,
  poolConnectionTimeoutMs: env.DB_POOL_CONNECTION_TIMEOUT_MS,
  statementTimeoutMs: env.DB_STATEMENT_TIMEOUT_MS,
  queryTimeoutMs: env.DB_QUERY_TIMEOUT_MS,
  transactionTimeoutMs: env.DB_TRANSACTION_TIMEOUT_MS,
  transactionMaxWaitMs: env.DB_TRANSACTION_MAX_WAIT_MS,
  lockTimeoutMs: env.DB_LOCK_TIMEOUT_MS,
  connectMaxRetries: env.DB_CONNECT_MAX_RETRIES,
  connectRetryBaseMs: env.DB_CONNECT_RETRY_BASE_MS,
  startupProbeTimeoutMs: env.DB_STARTUP_PROBE_TIMEOUT_MS,
  sslModeNormalized: runtimeTarget?.sslMode ?? null,
  usesPooledRuntimeUrl: runtimeTarget?.isPooler ?? false,
  usesUnpooledMigrationUrl: Boolean(
    env.DATABASE_URL_UNPOOLED && env.DATABASE_URL_UNPOOLED !== env.DATABASE_URL,
  ),
} as const;

export const pgPool = new pg.Pool({
  connectionString: runtimeConnectionString,
  max: databaseReliabilityConfig.poolMax,
  idleTimeoutMillis: databaseReliabilityConfig.poolIdleTimeoutMs,
  connectionTimeoutMillis: databaseReliabilityConfig.poolConnectionTimeoutMs,
  query_timeout: databaseReliabilityConfig.queryTimeoutMs,
  statement_timeout: databaseReliabilityConfig.statementTimeoutMs,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
});

pgPool.on('error', (error: Error) => {
  const classified = classifyDatabaseError(error);
  logger.error(
    { category: classified.category, message: classified.safeMessage },
    'Unexpected PostgreSQL pool error',
  );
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
  const classified = classifyDatabaseError({ message: event.message });
  logger.error(
    { target: event.target, category: classified.category, message: classified.safeMessage },
    'Prisma client error',
  );
});

if (env.NODE_ENV === 'development') {
  prisma.$on('warn', (event) => {
    logger.warn({ target: event.target, message: event.message }, 'Prisma client warning');
  });
}

export class DatabaseConnectionError extends Error {
  public readonly category: DatabaseErrorCategory;
  public readonly retryable: boolean;

  constructor(category: DatabaseErrorCategory, message: string, retryable: boolean) {
    super(message);
    this.name = 'DatabaseConnectionError';
    this.category = category;
    this.retryable = retryable;
  }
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
  category?: DatabaseErrorCategory;
}

async function runBoundedDatabaseProbe(timeoutMs: number): Promise<void> {
  let timeoutHandle: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`PostgreSQL startup probe timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    await prisma.$connect();
    await Promise.race([prisma.$queryRaw`SELECT 1`, timeoutPromise]);
  } finally {
    clearTimeout(timeoutHandle);
  }
}

export async function connectDatabase(options?: {
  maxRetries?: number;
  baseDelayMs?: number;
  probeTimeoutMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<void> {
  const maxRetries = options?.maxRetries ?? databaseReliabilityConfig.connectMaxRetries;
  const baseDelayMs = options?.baseDelayMs ?? databaseReliabilityConfig.connectRetryBaseMs;
  const probeTimeoutMs = options?.probeTimeoutMs ?? databaseReliabilityConfig.startupProbeTimeoutMs;
  const sleep =
    options?.sleepFn ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));

  const totalAttempts = 1 + maxRetries;

  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    try {
      await runBoundedDatabaseProbe(probeTimeoutMs);
      logger.info(
        {
          attempt,
          host: runtimeTarget?.hostname ?? 'unknown',
          pooled: runtimeTarget?.isPooler ?? false,
          sslMode: runtimeTarget?.sslMode ?? null,
        },
        'PostgreSQL connection established via Prisma',
      );
      return;
    } catch (error) {
      const classified = classifyDatabaseError(error);
      const isLastAttempt = attempt >= totalAttempts || !classified.retryable;

      if (isLastAttempt) {
        logger.error(
          {
            attempt,
            totalAttempts,
            category: classified.category,
            host: runtimeTarget?.hostname ?? 'unknown',
            message: classified.safeMessage,
          },
          'PostgreSQL startup connection failed',
        );
        throw new DatabaseConnectionError(
          classified.category,
          `[${classified.category}] ${classified.safeMessage}`,
          classified.retryable,
        );
      }

      const expDelay = Math.min(baseDelayMs * 2 ** (attempt - 1), 10_000);
      const jitter = Math.floor(Math.random() * Math.max(50, Math.round(expDelay * 0.25)));
      const waitMs = expDelay + jitter;

      logger.warn(
        {
          attempt,
          totalAttempts,
          retryInMs: waitMs,
          category: classified.category,
          host: runtimeTarget?.hostname ?? 'unknown',
          message: classified.safeMessage,
        },
        'Transient PostgreSQL startup failure; retrying with bounded backoff',
      );
      await sleep(waitMs);
    }
  }
}

export async function checkDatabaseHealth(
  timeoutMs = Math.min(databaseReliabilityConfig.queryTimeoutMs, 5_000),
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
    const classified = classifyDatabaseError(error);
    logger.error(
      { category: classified.category, message: classified.safeMessage },
      'PostgreSQL readiness check failed',
    );
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - start),
      category: classified.category,
      message: classified.safeMessage,
    };
  } finally {
    clearTimeout(timeoutHandle);
  }
}

let disconnectPromise: Promise<void> | null = null;

export async function disconnectDatabase(): Promise<void> {
  if (disconnectPromise) {
    return disconnectPromise;
  }

  disconnectPromise = (async () => {
    await prisma.$disconnect();
    await pgPool.end();
    logger.info('PostgreSQL connection pool closed');
  })();

  return disconnectPromise;
}
