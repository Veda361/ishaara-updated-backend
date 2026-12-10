import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import type { SessionResolver } from '../../auth/session.service.js';
import {
  PlatformRole,
  ReconciliationStatus,
  DiscrepancyResolutionStatus,
} from '../../generated/prisma/enums.js';
import { adminService } from '../../modules/admin/admin.service.js';
import { analyticsService } from '../../modules/analytics/analytics.service.js';
import { featureFlagsService } from '../../modules/feature-flags/feature-flags.service.js';
import { notificationsService } from '../../modules/notifications/notifications.service.js';
import { operationalMonitoringService } from '../../modules/operational-monitoring/operational-monitoring.service.js';
import { reconciliationService } from '../../modules/reconciliation/reconciliation.service.js';
import { ACCOUNT_STATUSES, GLOBAL_ROLES } from '../../shared/constants/roles.js';

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RECON_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DISC_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function mockAdminResolver(): SessionResolver {
  return (headers) => {
    if (headers.authorization !== 'Bearer admin-all') {
      return Promise.resolve(null);
    }
    return Promise.resolve({
      user: {
        id: ADMIN_ID,
        email: 'ops@ishaara.test',
        emailVerified: true,
        name: 'Platform Admin',
        phoneNumber: null,
        phoneNumberVerified: false,
        globalRole: GLOBAL_ROLES.PASSENGER,
        accountStatus: ACCOUNT_STATUSES.ACTIVE,
        isActive: true,
        isPlatformReviewer: true,
        platformRoles: [PlatformRole.PLATFORM_ADMIN, PlatformRole.FINANCE_OPERATOR],
      },
      session: {
        id: 'sess-p6',
        userId: ADMIN_ID,
        expiresAt: new Date(Date.now() + 60_000),
        token: 'tok',
      },
    });
  };
}

describe('Phase 6 HTTP Integration Workflows & OpenAPI Contract', () => {
  const app = createApp({
    mountBetterAuth: false,
    sessionResolver: mockAdminResolver(),
    checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
  });

  it('exposes /health/live, /health/ready, and Phase 6 OpenAPI 3.1 endpoints', async () => {
    const live = await request(app).get('/health/live');
    expect(live.status).toBe(200);
    expect(live.body.data.status).toBe('alive');

    const ready = await request(app).get('/health/ready');
    expect(ready.status).toBe(200);

    const spec = await request(app).get('/api/v1/openapi.json');
    expect(spec.status).toBe(200);
    expect(spec.body.info.version).toBe('0.6.0');
    expect(spec.body.paths['/admin/overview']).toBeDefined();
    expect(spec.body.paths['/reconciliation/run']).toBeDefined();
    expect(spec.body.paths['/analytics/platform/overview']).toBeDefined();
    expect(spec.body.paths['/ops/metrics']).toBeDefined();
  });

  it('handles platform admin overview, reconciliation, analytics, device tokens, feature flags & metrics', async () => {
    vi.spyOn(adminService, 'getPlatformOverview').mockResolvedValueOnce({
      totalUsers: 120,
      activePassengers: 90,
      activeDrivers: 20,
      registeredAgencies: 5,
      pendingDriverVerifications: 3,
      activeJourneys: 12,
      completedJourneys: 40,
      cancelledJourneys: 2,
      activeBookings: 15,
      capturedPaymentCount: 38,
      paymentVolumeMinor: 1900000,
      platformCommissionMinor: 190000,
      pendingSettlementsCount: 2,
      pendingSettlementsMinor: '500000',
      openSosIncidents: 1,
      openSupportTickets: 4,
    });

    const overviewRes = await request(app)
      .get('/api/v1/admin/overview')
      .set('Authorization', 'Bearer admin-all');
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.totalUsers).toBe(120);

    vi.spyOn(reconciliationService, 'runReconciliation').mockResolvedValueOnce({
      id: RECON_ID,
      providerName: 'razorpay',
      currency: 'INR',
      periodStart: new Date(),
      periodEnd: new Date(),
      status: ReconciliationStatus.DISCREPANCIES_FOUND,
      totalPlatformCount: 1,
      totalGatewayCount: 1,
      matchedCount: 0,
      discrepancyCount: 1,
      platformTotalMinor: '10000',
      gatewayTotalMinor: '9500',
      initiatedByUserId: ADMIN_ID,
      resolvedByUserId: null,
      summaryNotes: 'Daily recon',
      completedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      discrepancies: [],
    });

    const reconRes = await request(app)
      .post('/api/v1/reconciliation/run')
      .set('Authorization', 'Bearer admin-all')
      .send({
        providerName: 'razorpay',
        currency: 'INR',
        periodStart: '2026-12-01T00:00:00.000Z',
        periodEnd: '2026-12-02T00:00:00.000Z',
        gatewayTransactions: [
          {
            providerOrderId: 'order_123',
            providerPaymentId: 'pay_123',
            amountMinorUnits: 9500,
            currency: 'INR',
            status: 'captured',
          },
        ],
      });
    expect(reconRes.status).toBe(201);
    expect(reconRes.body.data.discrepancyCount).toBe(1);

    vi.spyOn(reconciliationService, 'resolveDiscrepancy').mockResolvedValueOnce({
      id: DISC_ID,
      reconciliationId: RECON_ID,
      paymentTransactionId: null,
      providerOrderId: 'order_123',
      providerPaymentId: 'pay_123',
      discrepancyType: 'AMOUNT_MISMATCH',
      platformAmountMinor: '10000',
      gatewayAmountMinor: '9500',
      platformStatus: 'CAPTURED',
      gatewayStatus: 'captured',
      currency: 'INR',
      resolutionStatus: DiscrepancyResolutionStatus.RESOLVED_NO_ACTION,
      resolutionNotes: 'Gateway fee rounded minor adjustment',
      compensatingJournalEntryId: null,
      resolvedByUserId: ADMIN_ID,
      resolvedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const resolveRes = await request(app)
      .post(`/api/v1/reconciliation/discrepancies/${DISC_ID}/resolve`)
      .set('Authorization', 'Bearer admin-all')
      .send({
        resolutionStatus: DiscrepancyResolutionStatus.RESOLVED_NO_ACTION,
        resolutionNotes: 'Gateway fee rounded minor adjustment',
      });
    expect(resolveRes.status).toBe(200);

    vi.spyOn(analyticsService, 'getPlatformAnalyticsOverview').mockResolvedValueOnce({
      window: { from: '', to: '', timezone: 'Asia/Kolkata', currency: 'INR' },
      activeUsers: { dau: 10, wau: 30, mau: 80 },
      growthTrends: { passengers: [], drivers: [], agencies: [] },
      journeys: {
        totalJourneys: 10,
        publishedOrActive: 5,
        completedJourneys: 5,
        cancelledJourneys: 0,
        completionRate: 0.5,
        cancellationRate: 0,
        publicationTrends: [],
      },
      bookings: {
        totalBookings: 10,
        confirmedOrCompletedBookings: 8,
        cancelledBookings: 2,
        bookingConversionRate: 0.8,
        cancellationRate: 0.2,
        averageBookingValueMinor: 50000,
      },
      financials: {
        currency: 'INR',
        grossBookingValueMinor: 400000,
        capturedPaymentsMinor: 400000,
        refundsTotalMinor: 0,
        platformCommissionRevenueMinor: 40000,
        outstandingPayablesMinor: {
          driverPayablesMinor: '360000',
          agencyPayablesMinor: '0',
          totalPayablesMinor: '360000',
        },
        paymentSuccessRate: 1,
        refundRate: 0,
      },
      operations: {
        supportResolvedCount: 4,
        supportAvgResolutionTimeHours: 1.5,
        sosIncidentTrends: [],
      },
    });

    const analyticsRes = await request(app)
      .get('/api/v1/analytics/platform/overview?timezone=Asia/Kolkata&currency=INR')
      .set('Authorization', 'Bearer admin-all');
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.financials.grossBookingValueMinor).toBe(400000);
    expect(analyticsRes.body.data.financials.platformCommissionRevenueMinor).toBe(40000);

    vi.spyOn(notificationsService, 'registerDeviceToken').mockResolvedValueOnce({
      id: DISC_ID,
      platform: 'ANDROID',
      providerName: 'fcm',
      deviceLabel: 'Pixel 9',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      tokenPreview: '***wxyz',
    });

    const tokenRes = await request(app)
      .post('/api/v1/notifications/device-tokens')
      .set('Authorization', 'Bearer admin-all')
      .send({
        platform: 'ANDROID',
        deviceToken: 'fcm-device-token-1234567890-wxyz',
        deviceLabel: 'Pixel 9',
      });
    expect(tokenRes.status).toBe(201);
    expect(tokenRes.body.data.tokenPreview).toBe('***wxyz');
    expect(tokenRes.body.data.deviceToken).toBeUndefined();

    vi.spyOn(featureFlagsService, 'upsertFlag').mockResolvedValueOnce({
      id: DISC_ID,
      key: 'NEW_CHECKOUT_FLOW',
      description: 'Rollout flag',
      enabled: true,
      rolloutPercentage: 50,
      metadata: null,
      updatedByUserId: ADMIN_ID,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const flagRes = await request(app)
      .put('/api/v1/feature-flags/NEW_CHECKOUT_FLOW')
      .set('Authorization', 'Bearer admin-all')
      .send({
        description: 'Rollout flag',
        enabled: true,
        rolloutPercentage: 50,
        reason: 'Enable 50% canary',
      });
    expect(flagRes.status).toBe(200);

    vi.spyOn(operationalMonitoringService, 'getOperationalMetrics').mockResolvedValueOnce({
      timestamp: new Date().toISOString(),
      processRole: 'all',
      uptimeSeconds: 100,
      dependencies: {
        postgres: { status: 'up', latencyMs: 1 },
        pgPool: { totalCount: 5, idleCount: 4, waitingCount: 0 },
        redis: { status: 'up', latencyMs: 1 },
      },
      httpAndRealtime: {
        requestCount: 10,
        error4xxCount: 0,
        error5xxCount: 0,
        errorRate5xx: 0,
        avgLatencyMs: 5,
        p95LatencyMs: 12,
        activeSockets: 2,
        webhooks: { received: 1, processed: 1, invalidSignature: 0, failed: 0 },
        lastWorkerHeartbeatAt: new Date().toISOString(),
      },
      paymentWebhookDatabaseCounts: {},
      queues: {},
      workerHeartbeats: [],
      providers: {} as never,
    });

    const opsRes = await request(app)
      .get('/api/v1/ops/metrics')
      .set('Authorization', 'Bearer admin-all');
    expect(opsRes.status).toBe(200);
    expect(opsRes.body.data.dependencies.postgres.status).toBe('up');
  });
});
