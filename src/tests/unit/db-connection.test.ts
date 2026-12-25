import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyDatabaseError,
  diagnoseDatabaseConnection,
  normalizeNeonSslConnectionString,
  parseSafeDatabaseTarget,
  redactDatabaseErrorMessage,
} from '../../config/db-diagnostics.js';
import {
  checkDatabaseHealth,
  connectDatabase,
  DatabaseConnectionError,
  databaseReliabilityConfig,
  pgPool,
  prisma,
} from '../../config/database.js';
import { parseEnv } from '../../config/env.js';

const baseValidEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  PORT: '3001',
  API_PREFIX: '/api/v1',
  APP_URL: 'http://localhost:3001',
  DATABASE_URL:
    'postgresql://user:secret@ep-demo-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require',
  DATABASE_URL_UNPOOLED:
    'postgresql://user:secret@ep-demo.us-east-2.aws.neon.tech/neondb?sslmode=require',
  REDIS_URL: 'redis://localhost:6379',
  BETTER_AUTH_SECRET: 'a-secure-development-secret-with-more-than-32-chars',
  BETTER_AUTH_URL: 'http://localhost:3001',
  SMS_PROVIDER: 'disabled',
  LOG_LEVEL: 'info',
  CORS_ALLOWED_ORIGINS: 'http://localhost:3000',
};

describe('Neon PostgreSQL / Prisma 7 Connection Diagnostics & Reliability', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects missing and malformed DATABASE_URL values and parses safe targets without secrets', () => {
    expect(() => parseSafeDatabaseTarget(undefined)).toThrow(/missing/i);
    expect(() => parseSafeDatabaseTarget('')).toThrow(/missing/i);
    expect(() => parseSafeDatabaseTarget('not-a-uri')).toThrow(/malformed/i);
    expect(() => parseSafeDatabaseTarget('mysql://user:pass@host/db')).toThrow(/postgresql/i);

    expect(() => parseEnv({ ...baseValidEnv, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({ ...baseValidEnv, DATABASE_URL: 'http://localhost:5432/db' })).toThrow(
      /PostgreSQL connection URI/,
    );

    const parsedPooled = parseSafeDatabaseTarget(baseValidEnv['DATABASE_URL']);
    expect(parsedPooled).toEqual({
      scheme: 'postgresql',
      hostname: 'ep-demo-pooler.us-east-2.aws.neon.tech',
      port: 5432,
      database: 'neondb',
      sslMode: 'require',
      channelBinding: null,
      isPooler: true,
      isLoopback: false,
    });
    expect(JSON.stringify(parsedPooled)).not.toContain('secret');

    const parsedDirect = parseSafeDatabaseTarget(baseValidEnv['DATABASE_URL_UNPOOLED']);
    expect(parsedDirect.isPooler).toBe(false);
    expect(parsedDirect.hostname).toBe('ep-demo.us-east-2.aws.neon.tech');
  });

  it('normalizes remote Neon sslmode=require to sslmode=verify-full while leaving loopback local DBs intact', () => {
    const normalizedNeon = normalizeNeonSslConnectionString(
      'postgresql://user:secret@ep-demo-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require',
    );
    const neonUrl = new URL(normalizedNeon);
    expect(neonUrl.searchParams.get('sslmode')).toBe('verify-full');
    expect(neonUrl.searchParams.get('channel_binding')).toBe('require');

    const normalizedMissingMode = normalizeNeonSslConnectionString(
      'postgresql://user:secret@ep-demo-pooler.us-east-2.aws.neon.tech/neondb',
    );
    expect(new URL(normalizedMissingMode).searchParams.get('sslmode')).toBe('verify-full');

    const localUrl = 'postgresql://ishaara_test:pw@127.0.0.1:5433/ishaara_test?schema=public';
    expect(normalizeNeonSslConnectionString(localUrl)).toBe(localUrl);
  });

  it('verifies pool reliability defaults and redacts credentials in error messages', () => {
    const parsed = parseEnv(baseValidEnv);
    expect(parsed.DB_POOL_CONNECTION_TIMEOUT_MS).toBe(15_000);
    expect(parsed.DB_CONNECT_MAX_RETRIES).toBe(3);
    expect(parsed.DB_STARTUP_PROBE_TIMEOUT_MS).toBe(15_000);
    expect(databaseReliabilityConfig.poolConnectionTimeoutMs).toBeGreaterThanOrEqual(5_000);
    expect(pgPool.options.keepAlive).toBe(true);

    const redacted = redactDatabaseErrorMessage(
      'Failed connecting to postgresql://user:supersecret@ep-demo.neon.tech/neondb',
    );
    expect(redacted).not.toContain('supersecret');
    expect(redacted).toContain('postgresql://<redacted>');
  });

  it('accurately classifies DNS, TCP timeout, TLS, auth, pool timeout, query timeout, and disconnect errors', () => {
    expect(classifyDatabaseError({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND' })).toEqual(
      expect.objectContaining({ category: 'DNS_FAILURE', retryable: true }),
    );
    expect(classifyDatabaseError({ code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' })).toEqual(
      expect.objectContaining({ category: 'TCP_TIMEOUT', retryable: true }),
    );
    expect(
      classifyDatabaseError({
        code: 'UNABLE_TO_VERIFY_LEAF_CERTIFICATE',
        message: 'unable to verify the first certificate',
      }),
    ).toEqual(expect.objectContaining({ category: 'TLS_ERROR', retryable: false }));
    expect(
      classifyDatabaseError({
        code: '28P01',
        message: 'password authentication failed for user "neondb_owner"',
      }),
    ).toEqual(expect.objectContaining({ category: 'AUTH_FAILURE', retryable: false }));
    expect(
      classifyDatabaseError(new Error('Connection terminated due to connection timeout')),
    ).toEqual(expect.objectContaining({ category: 'POOL_TIMEOUT', retryable: true }));
    expect(
      classifyDatabaseError({
        code: '57014',
        message: 'canceling statement due to statement timeout',
      }),
    ).toEqual(expect.objectContaining({ category: 'QUERY_TIMEOUT', retryable: false }));
    expect(classifyDatabaseError(new Error('Connection terminated unexpectedly'))).toEqual(
      expect.objectContaining({ category: 'CONNECTION_TERMINATED', retryable: true }),
    );
  });

  it('retries transient startup timeouts with bounded backoff and fails fast on authentication errors', async () => {
    const connectSpy = vi.spyOn(prisma, '$connect').mockResolvedValue(undefined);
    const querySpy = vi
      .spyOn(prisma, '$queryRaw')
      .mockRejectedValueOnce(new Error('Connection terminated due to connection timeout'))
      .mockRejectedValueOnce(new Error('Connection terminated due to connection timeout'))
      .mockResolvedValueOnce([{ '?column?': 1 }] as never);
    const sleepSpy = vi.fn().mockResolvedValue(undefined);

    await connectDatabase({
      maxRetries: 3,
      baseDelayMs: 50,
      probeTimeoutMs: 500,
      sleepFn: sleepSpy,
    });

    expect(querySpy).toHaveBeenCalledTimes(3);
    expect(connectSpy).toHaveBeenCalledTimes(3);
    expect(sleepSpy).toHaveBeenCalledTimes(2);

    querySpy.mockReset();
    sleepSpy.mockClear();
    querySpy.mockRejectedValue(
      Object.assign(new Error('password authentication failed for user "x"'), { code: '28P01' }),
    );

    await expect(
      connectDatabase({
        maxRetries: 3,
        baseDelayMs: 50,
        probeTimeoutMs: 500,
        sleepFn: sleepSpy,
      }),
    ).rejects.toMatchObject({
      name: 'DatabaseConnectionError',
      category: 'AUTH_FAILURE',
      retryable: false,
    });
    // Non-retryable error must fail fast on attempt 1 without sleeping
    expect(sleepSpy).not.toHaveBeenCalled();
  });

  it('throws classified DatabaseConnectionError when startup probe exhausts retries', async () => {
    vi.spyOn(prisma, '$connect').mockResolvedValue(undefined);
    vi.spyOn(prisma, '$queryRaw').mockRejectedValue(
      new Error('Connection terminated due to connection timeout'),
    );
    const sleepSpy = vi.fn().mockResolvedValue(undefined);

    let captured: unknown;
    try {
      await connectDatabase({
        maxRetries: 2,
        baseDelayMs: 25,
        probeTimeoutMs: 500,
        sleepFn: sleepSpy,
      });
    } catch (err) {
      captured = err;
    }

    expect(captured).toBeInstanceOf(DatabaseConnectionError);
    expect((captured as DatabaseConnectionError).category).toBe('POOL_TIMEOUT');
    expect(sleepSpy).toHaveBeenCalledTimes(2);
  });

  it('reports database down on Prisma query failures and passes readiness when healthy', async () => {
    const spy = vi
      .spyOn(prisma, '$queryRaw')
      .mockRejectedValueOnce(new Error('Connection terminated unexpectedly'))
      .mockResolvedValueOnce([{ '?column?': 1 }] as never);

    const unhealthy = await checkDatabaseHealth(500);
    expect(unhealthy.status).toBe('down');
    expect(unhealthy.category).toBe('CONNECTION_TERMINATED');

    const healthy = await checkDatabaseHealth(500);
    expect(healthy.status).toBe('up');
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('returns structured failure diagnostic without throwing when URL is missing or malformed', async () => {
    const missing = await diagnoseDatabaseConnection({
      label: 'Missing Test',
      connectionString: undefined,
    });
    expect(missing.envPresent).toBe(false);
    expect(missing.urlValid).toBe(false);
    expect(missing.postgres.category).toBe('MISSING_CONFIG');

    const malformed = await diagnoseDatabaseConnection({
      label: 'Malformed Test',
      connectionString: 'invalid://bad',
    });
    expect(malformed.urlValid).toBe(false);
    expect(malformed.postgres.category).toBe('MALFORMED_URL');
  });

  it('closes Prisma and pgPool cleanly and idempotently on graceful shutdown', async () => {
    vi.resetModules();
    const dbMod = await import('../../config/database.js');
    const disconnectSpy = vi.spyOn(dbMod.prisma, '$disconnect').mockResolvedValue(undefined);
    const poolEndSpy = vi
      .spyOn(dbMod.pgPool, 'end')
      .mockImplementation(() => Promise.resolve() as never);

    await Promise.all([dbMod.disconnectDatabase(), dbMod.disconnectDatabase()]);
    await dbMod.disconnectDatabase();

    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(poolEndSpy).toHaveBeenCalledTimes(1);
  });
});
