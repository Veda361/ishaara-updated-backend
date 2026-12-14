import { afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../config/database.js';
import { PlatformRole } from '../../generated/prisma/enums.js';
import { resolvePlatformAuthForUser } from '../../middleware/platform-permission.js';
import { assertSafeTestDatabaseUrl } from '../setup.js';

describe('Test infrastructure isolation & platform auth resolution regression tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('allows only local test database URLs ending with _test', () => {
    expect(() => {
      assertSafeTestDatabaseUrl(
        'postgresql://ishaara_test:ishaara_test_password_local@127.0.0.1:5433/ishaara_test?schema=public',
      );
    }).not.toThrow();
    expect(() => {
      assertSafeTestDatabaseUrl('postgresql://user:pass@localhost:5432/ci_test');
    }).not.toThrow();
    expect(() => {
      assertSafeTestDatabaseUrl('postgresql://user:pass@postgres-test:5432/ishaara_test');
    }).not.toThrow();
  });

  it('rejects remote hosts, non-test database names, and malformed URLs', () => {
    expect(() => {
      assertSafeTestDatabaseUrl('postgresql://user:pass@ep-demo.us-east-1.aws.neon.tech/neondb');
    }).toThrow(/non-local database host/i);
    expect(() => {
      assertSafeTestDatabaseUrl('postgresql://user:pass@ep-demo.neon.tech/ishaara_test');
    }).toThrow(/non-local database host/i);
    expect(() => {
      assertSafeTestDatabaseUrl('postgresql://user:pass@127.0.0.1:5432/ishaara');
    }).toThrow(/must end with "_test"/i);
    expect(() => {
      assertSafeTestDatabaseUrl('not-a-valid-url');
    }).toThrow(/Invalid test database URL/i);
  });

  it('does not query PostgreSQL when preloadedRoles is explicitly [] even under RUN_POSTGIS_TESTS=true', async () => {
    vi.stubEnv('RUN_POSTGIS_TESTS', 'true');
    const findManySpy = vi.spyOn(prisma.adminRoleAssignment, 'findMany');

    const result = await resolvePlatformAuthForUser({
      userId: '11111111-1111-4111-8111-111111111111',
      isPlatformReviewer: false,
      preloadedRoles: [],
    });

    expect(findManySpy).not.toHaveBeenCalled();
    expect(result.roles).toEqual([]);
    expect(result.permissions.size).toBe(0);
    expect(result.primaryRole).toBe('NONE');
  });

  it('queries PostgreSQL adminRoleAssignment when preloadedRoles is omitted under RUN_POSTGIS_TESTS=true', async () => {
    vi.stubEnv('RUN_POSTGIS_TESTS', 'true');
    const findManySpy = vi.spyOn(prisma.adminRoleAssignment, 'findMany').mockResolvedValueOnce([
      {
        role: PlatformRole.SUPPORT_AGENT,
        permissionsJson: null,
      },
    ] as never);

    const result = await resolvePlatformAuthForUser({
      userId: '22222222-2222-4222-8222-222222222222',
      isPlatformReviewer: false,
    });

    expect(findManySpy).toHaveBeenCalledTimes(1);
    expect(result.roles).toEqual([PlatformRole.SUPPORT_AGENT]);
    expect(result.permissions.has('platform:support:manage')).toBe(true);
    expect(result.permissions.has('platform:finance:read')).toBe(false);
    expect(result.primaryRole).toBe(PlatformRole.SUPPORT_AGENT);
  });
});
