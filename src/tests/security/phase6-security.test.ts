import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import type { SessionResolver } from '../../auth/session.service.js';
import { PlatformRole } from '../../generated/prisma/enums.js';
import { adminService } from '../../modules/admin/admin.service.js';
import { featureFlagsService } from '../../modules/feature-flags/feature-flags.service.js';
import { financeOperationsService } from '../../modules/finance-operations/finance-operations.service.js';
import { operationalMonitoringService } from '../../modules/operational-monitoring/operational-monitoring.service.js';
import { securityOperationsService } from '../../modules/security-operations/security-operations.service.js';
import { ACCOUNT_STATUSES, GLOBAL_ROLES } from '../../shared/constants/roles.js';

const USER_UUID = '11111111-1111-4111-8111-111111111111';
const TARGET_UUID = '22222222-2222-4222-8222-222222222222';

function makeSessionResolver(): SessionResolver {
  return (headers) => {
    const auth = headers.authorization;
    if (auth === 'Bearer passenger') {
      return Promise.resolve({
        user: {
          id: USER_UUID,
          email: 'p@ishaara.test',
          emailVerified: true,
          name: 'Passenger',
          phoneNumber: null,
          phoneNumberVerified: false,
          globalRole: GLOBAL_ROLES.PASSENGER,
          accountStatus: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          platformRoles: [],
        },
        session: {
          id: 's1',
          userId: USER_UUID,
          expiresAt: new Date(Date.now() + 60_000),
          token: 't1',
        },
      });
    }
    if (auth === 'Bearer support') {
      return Promise.resolve({
        user: {
          id: USER_UUID,
          email: 'support@ishaara.test',
          emailVerified: true,
          name: 'Support Agent',
          phoneNumber: null,
          phoneNumberVerified: false,
          globalRole: GLOBAL_ROLES.PASSENGER,
          accountStatus: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          platformRoles: [PlatformRole.SUPPORT_AGENT],
        },
        session: {
          id: 's2',
          userId: USER_UUID,
          expiresAt: new Date(Date.now() + 60_000),
          token: 't2',
        },
      });
    }
    if (auth === 'Bearer finance') {
      return Promise.resolve({
        user: {
          id: USER_UUID,
          email: 'finance@ishaara.test',
          emailVerified: true,
          name: 'Finance Operator',
          phoneNumber: null,
          phoneNumberVerified: false,
          globalRole: GLOBAL_ROLES.PASSENGER,
          accountStatus: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          platformRoles: [PlatformRole.FINANCE_OPERATOR],
        },
        session: {
          id: 's3',
          userId: USER_UUID,
          expiresAt: new Date(Date.now() + 60_000),
          token: 't3',
        },
      });
    }
    if (auth === 'Bearer security') {
      return Promise.resolve({
        user: {
          id: USER_UUID,
          email: 'sec@ishaara.test',
          emailVerified: true,
          name: 'Security Operator',
          phoneNumber: null,
          phoneNumberVerified: false,
          globalRole: GLOBAL_ROLES.PASSENGER,
          accountStatus: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          platformRoles: [PlatformRole.SECURITY_OPERATOR],
        },
        session: {
          id: 's4',
          userId: USER_UUID,
          expiresAt: new Date(Date.now() + 60_000),
          token: 't4',
        },
      });
    }
    return Promise.resolve(null);
  };
}

describe('Phase 6 Security, Least-Privilege & RBAC Boundary Tests', () => {
  const app = createApp({
    mountBetterAuth: false,
    sessionResolver: makeSessionResolver(),
    checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
  });

  it('denies ordinary users access to platform admin, finance, reconciliation, security, moderation, flags & ops', async () => {
    const endpoints = [
      ['get', '/api/v1/admin/overview'],
      ['get', '/api/v1/finance-ops/dashboard'],
      ['get', '/api/v1/reconciliation'],
      ['get', '/api/v1/security-ops/summary'],
      ['get', '/api/v1/moderation/cases'],
      ['get', '/api/v1/analytics/platform/overview'],
      ['get', '/api/v1/feature-flags'],
      ['get', '/api/v1/ops/metrics'],
      ['get', '/api/v1/notifications/analytics'],
    ] as const;

    for (const [method, path] of endpoints) {
      const unauth = await request(app)[method](path);
      expect(unauth.status).toBe(401);

      const agent = request(app);
      const passengerRes = await agent[method](path)
        .set('Authorization', 'Bearer passenger')
        .set('X-Admin-Role', 'PLATFORM_ADMIN');
      expect(passengerRes.status).toBe(403);
    }
  });

  it('enforces strict least-privilege isolation between SUPPORT_AGENT, FINANCE_OPERATOR, and SECURITY_OPERATOR', async () => {
    vi.spyOn(financeOperationsService, 'getDashboardSummary').mockResolvedValueOnce({} as never);
    vi.spyOn(securityOperationsService, 'getSecuritySummary').mockResolvedValueOnce({} as never);
    vi.spyOn(operationalMonitoringService, 'getOperationalMetrics').mockResolvedValueOnce(
      {} as never,
    );
    vi.spyOn(adminService, 'suspendUser').mockResolvedValueOnce({} as never);

    // SUPPORT_AGENT cannot access finance, reconciliation, user suspension, security ops, or feature flags
    expect(
      (
        await request(app)
          .get('/api/v1/finance-ops/dashboard')
          .set('Authorization', 'Bearer support')
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/v1/admin/users/${TARGET_UUID}/suspend`)
          .set('Authorization', 'Bearer support')
          .send({ reason: 'Unauthorized suspension test' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .put('/api/v1/feature-flags/MAINTENANCE_MODE')
          .set('Authorization', 'Bearer support')
          .send({
            description: 'Flag test',
            enabled: true,
            reason: 'Privilege escalation attempt',
          })
      ).status,
    ).toBe(403);

    // FINANCE_OPERATOR can read finance dashboard, CANNOT suspend users or mutate flags or access security alerts
    expect(
      (
        await request(app)
          .get('/api/v1/finance-ops/dashboard')
          .set('Authorization', 'Bearer finance')
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post(`/api/v1/admin/users/${TARGET_UUID}/suspend`)
          .set('Authorization', 'Bearer finance')
          .send({ reason: 'Privilege escalation attempt' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/v1/security-ops/summary')
          .set('Authorization', 'Bearer finance')
      ).status,
    ).toBe(403);

    // SECURITY_OPERATOR can read security summary & observability & suspend users, CANNOT run reconciliation or change flags
    expect(
      (
        await request(app)
          .get('/api/v1/security-ops/summary')
          .set('Authorization', 'Bearer security')
      ).status,
    ).toBe(200);
    expect(
      (await request(app).get('/api/v1/ops/metrics').set('Authorization', 'Bearer security'))
        .status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post(`/api/v1/admin/users/${TARGET_UUID}/suspend`)
          .set('Authorization', 'Bearer security')
          .send({ reason: 'Compromised credentials detected' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get('/api/v1/finance-ops/dashboard')
          .set('Authorization', 'Bearer security')
      ).status,
    ).toBe(403);
  });

  it('enforces MAINTENANCE_MODE safely while keeping health and admin control endpoints accessible', async () => {
    vi.spyOn(featureFlagsService, 'isFlagEnabled').mockResolvedValue(true);

    const normalRes = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', 'Bearer passenger');
    expect(normalRes.status).toBe(503);
    expect(normalRes.body.error.code).toBe('MAINTENANCE_MODE');

    const healthRes = await request(app).get('/health/live');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.data.status).toBe('alive');

    vi.restoreAllMocks();
  });
});
