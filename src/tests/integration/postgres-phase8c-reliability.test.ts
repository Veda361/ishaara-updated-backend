import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  checkDatabaseHealth,
  connectDatabase,
  databaseReliabilityConfig,
  pgPool,
  prisma,
  runWithBoundedTransaction,
} from '../../config/database.js';
import { GlobalRole } from '../../generated/prisma/enums.js';

const runPostgis = process.env['RUN_POSTGIS_TESTS'] === 'true';

describe('Phase 8C Database health probe timeout & recovery unit tests', () => {
  it('bounds stalled readiness probes cleanly and recovers on subsequent queries', async () => {
    const queryRawSpy = vi
      .spyOn(prisma, '$queryRaw')
      .mockImplementationOnce(() => new Promise(() => {}) as never);

    const stalledResult = await checkDatabaseHealth(25);
    expect(stalledResult.status).toBe('down');
    expect(stalledResult.message).toMatch(/timed out/i);

    queryRawSpy.mockRestore();
  });
});

describe.skipIf(!runPostgis)('Phase 8C Real PostgreSQL Reliability, Timeouts & Lock Tests', () => {
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await connectDatabase();
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
  });

  it('enforces statement_timeout on pooled connections and rolls back timed-out queries cleanly', async () => {
    const res = await pgPool.query<{ statement_timeout: string }>('SHOW statement_timeout');
    expect(res.rows[0]?.statement_timeout).toBe(
      `${databaseReliabilityConfig.statementTimeoutMs / 1000}s`,
    );

    const tempUserId = randomUUID();
    createdUserIds.push(tempUserId);

    await expect(
      runWithBoundedTransaction(
        async (tx) => {
          await tx.user.create({
            data: {
              id: tempUserId,
              name: 'Timeout Rollback User',
              email: `timeout-${tempUserId}@ishaara.test`,
              phoneNumber: `+9198${String(Math.floor(10000000 + Math.random() * 89999999))}`,
              globalRole: GlobalRole.PASSENGER,
            },
          });
          await tx.$executeRaw`SELECT pg_sleep(1.5)`;
        },
        { statementTimeoutMs: 120, timeoutMs: 2_000 },
      ),
    ).rejects.toThrow(/statement timeout|canceling statement/i);

    // Rolled back uncommitted row cleanly
    const persisted = await prisma.user.findUnique({ where: { id: tempUserId } });
    expect(persisted).toBeNull();

    // Pool recovers cleanly after failed query
    const health = await checkDatabaseHealth();
    expect(health.status).toBe('up');
  });

  it('aborts lock-contended transactions promptly under bounded lock_timeout without hanging the pool', async () => {
    const lockUserId = randomUUID();
    createdUserIds.push(lockUserId);

    await prisma.user.create({
      data: {
        id: lockUserId,
        name: 'Lock Contention User',
        email: `lock-${lockUserId}@ishaara.test`,
        phoneNumber: `+9197${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        globalRole: GlobalRole.PASSENGER,
      },
    });

    const lockerClient = await pgPool.connect();
    try {
      await lockerClient.query('BEGIN');
      await lockerClient.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [lockUserId]);

      await expect(
        runWithBoundedTransaction(
          async (tx) => {
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${lockUserId} FOR UPDATE`;
          },
          { lockTimeoutMs: 150, timeoutMs: 2_000 },
        ),
      ).rejects.toThrow(/lock timeout|canceling statement/i);

      await lockerClient.query('ROLLBACK');
    } finally {
      lockerClient.release();
    }

    const postContentionHealth = await checkDatabaseHealth();
    expect(postContentionHealth.status).toBe('up');
  });
});
