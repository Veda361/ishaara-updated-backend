import compression from 'compression';
import cors from 'cors';
import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { betterAuthNodeHandler } from './auth/auth.routes.js';
import type { SessionResolver } from './auth/session.service.js';
import { checkDatabaseHealth, type DependencyHealthResult } from './config/database.js';
import { env } from './config/env.js';
import { providerStatusSummary } from './config/providers.js';
import { checkRedisHealth } from './config/redis.js';
import { createRequireAuth } from './middleware/authentication.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFoundHandler } from './middleware/not-found.js';
import { requirePlatformPermission } from './middleware/platform-permission.js';
import {
  createApiRateLimiter,
  createAuthSensitiveRateLimiter,
  createOtpRateLimiter,
  createOtpVerifyRateLimiter,
  createPlatformAdminAuthRateLimiter,
} from './middleware/rate-limit.js';
import { httpLoggerMiddleware, requestContextMiddleware } from './middleware/request-context.js';
import { createAgenciesRouter } from './modules/agencies/agencies.routes.js';
import { createAgencyMembersRouter } from './modules/agency-members/agency-members.routes.js';
import { createAdminRouter } from './modules/admin/admin.routes.js';
import { createAnalyticsRouter } from './modules/analytics/analytics.routes.js';
import { createBookingsRouter } from './modules/bookings/bookings.routes.js';
import {
  createAgencyInvitationsRouter,
  createPublicInvitationsRouter,
} from './modules/driver-invitations/driver-invitations.routes.js';
import { createDriversRouter } from './modules/drivers/drivers.routes.js';
import { createFeatureFlagsRouter } from './modules/feature-flags/feature-flags.routes.js';
import { featureFlagsService } from './modules/feature-flags/feature-flags.service.js';
import { createFinanceOperationsRouter } from './modules/finance-operations/finance-operations.routes.js';
import { createJourneyDiscoveryRouter } from './modules/journey-discovery/journey-discovery.routes.js';
import { createJourneyOffersRouter } from './modules/journey-offers/journey-offers.routes.js';
import { createMapsRouter } from './modules/maps/maps.routes.js';
import { createMessagingRouter } from './modules/messaging/messaging.routes.js';
import { createModerationRouter } from './modules/moderation/moderation.routes.js';
import { createNotificationsRouter } from './modules/notifications/notifications.routes.js';
import { requestMetricsMiddleware } from './modules/operational-monitoring/metrics.registry.js';
import { createOperationalMonitoringRouter } from './modules/operational-monitoring/operational-monitoring.routes.js';
import { createPassengersRouter } from './modules/passengers/passengers.routes.js';
import { createPaymentsRouter } from './modules/payments/payments.routes.js';
import { createRatingsRouter } from './modules/ratings/ratings.routes.js';
import { createReconciliationRouter } from './modules/reconciliation/reconciliation.routes.js';
import { createSecurityOperationsRouter } from './modules/security-operations/security-operations.routes.js';
import { createSettlementsRouter } from './modules/settlements/settlements.routes.js';
import { createSosRouter } from './modules/sos/sos.routes.js';
import { createSupportRouter } from './modules/support/support.routes.js';
import { createTrackingRouter } from './modules/tracking/tracking.routes.js';
import { createUsersRouter } from './modules/users/users.routes.js';
import { createVehiclesRouter } from './modules/vehicles/vehicles.routes.js';
import {
  createDocumentsRouter,
  createVerificationRouter,
} from './modules/verification/verification.routes.js';
import { buildOpenApiDocument } from './shared/contracts/openapi.js';
import { ForbiddenError } from './shared/errors/app-error.js';
import { sendSuccess } from './shared/utils/response.js';

export interface AppDependencies {
  checkDatabaseHealth: () => Promise<DependencyHealthResult>;
  checkRedisHealth: () => Promise<DependencyHealthResult>;
  mountBetterAuth?: boolean;
  betterAuthHandler?: RequestHandler;
  platformAdminAuthRateLimit?: number;
  sessionResolver?: SessionResolver;
  environment?: 'development' | 'test' | 'production';
  exposeApiDocs?: boolean;
}

const defaultDependencies: AppDependencies = {
  checkDatabaseHealth,
  checkRedisHealth,
  mountBetterAuth: true,
};

export function createApp(overrides: Partial<AppDependencies> = {}): Express {
  const deps: AppDependencies = {
    ...defaultDependencies,
    ...overrides,
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Request correlation ID, HTTP latency/error metrics & structured HTTP logging
  app.use(requestContextMiddleware);
  app.use(requestMetricsMiddleware);
  app.use(httpLoggerMiddleware);

  // Baseline HTTP security headers
  app.use(helmet());

  // Strict origin allowlist CORS policy
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (env.CORS_ALLOWED_ORIGINS.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(
          new ForbiddenError(`Origin "${origin}" is not allowed by CORS policy`, 'CORS_DENIED'),
        );
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-Agency-Id'],
    }),
  );

  const runtimeEnvironment = deps.environment ?? env.NODE_ENV;

  // Mount Better Auth BEFORE express.json() per Express 5 integration guidelines
  if (deps.mountBetterAuth) {
    app.use(`${env.API_PREFIX}/auth/phone-number/send-otp`, createOtpRateLimiter());
    app.use(`${env.API_PREFIX}/auth/phone-number/verify`, createOtpVerifyRateLimiter());
    app.use(
      `${env.API_PREFIX}/auth/platform-admin/*splat`,
      (_req: Request, _res: Response, next) => {
        if (runtimeEnvironment === 'production') {
          next(
            new ForbiddenError(
              'Temporary password authentication is strictly forbidden in production',
              'PLATFORM_ADMIN_PASSWORD_AUTH_FORBIDDEN_IN_PRODUCTION',
            ),
          );
          return;
        }
        next();
      },
    );
    app.use(
      `${env.API_PREFIX}/auth/platform-admin/sign-in`,
      createPlatformAdminAuthRateLimiter(deps.platformAdminAuthRateLimit),
    );
    const authSensitiveLimiter = createAuthSensitiveRateLimiter();
    app.use(`${env.API_PREFIX}/auth/sign-in/*splat`, authSensitiveLimiter);
    app.use(`${env.API_PREFIX}/auth/callback/*splat`, authSensitiveLimiter);
    app.all(`${env.API_PREFIX}/auth/*splat`, deps.betterAuthHandler ?? betterAuthNodeHandler);
  }

  // Response compression & bounded body parsing (preserve rawBody for payment webhook HMAC checks)
  app.use(compression());
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  // Liveness endpoints
  app.get('/health', (_req: Request, res: Response) => {
    sendSuccess(
      res,
      {
        status: 'ok',
        service: 'ishaara-backend',
        version: '0.6.0',
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      },
      'Service is alive',
    );
  });

  app.get('/health/live', (_req: Request, res: Response) => {
    sendSuccess(
      res,
      {
        status: 'alive',
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      },
      'Process is live',
    );
  });

  // Readiness endpoint verifying PostgreSQL and Redis connectivity
  app.get('/health/ready', async (_req: Request, res: Response) => {
    const [postgres, redis] = await Promise.all([
      deps.checkDatabaseHealth(),
      deps.checkRedisHealth(),
    ]);

    const isReady = postgres.status === 'up' && redis.status === 'up';
    const requestId = res.locals['requestId'] as string | undefined;

    if (!isReady) {
      res.status(503).json({
        success: false,
        message: 'Service dependencies are not ready',
        error: {
          code: 'SERVICE_UNAVAILABLE',
          details: [
            ...(postgres.status === 'down'
              ? [{ field: 'postgres', message: postgres.message ?? 'PostgreSQL unavailable' }]
              : []),
            ...(redis.status === 'down'
              ? [{ field: 'redis', message: redis.message ?? 'Redis unavailable' }]
              : []),
          ],
        },
        data: {
          status: 'not_ready',
          checks: { postgres, redis },
          timestamp: new Date().toISOString(),
        },
        ...(requestId ? { meta: { requestId } } : {}),
      });
      return;
    }

    sendSuccess(
      res,
      {
        status: 'ready',
        checks: { postgres, redis },
        timestamp: new Date().toISOString(),
      },
      'All dependencies are ready',
    );
  });

  // API v1 router & OpenAPI documentation
  const apiRouter = express.Router();
  apiRouter.use(createApiRateLimiter());

  apiRouter.use(async (req: Request, res: Response, next) => {
    if (
      req.path.startsWith('/admin') ||
      req.path.startsWith('/feature-flags') ||
      req.path.startsWith('/ops') ||
      req.path === '/openapi.json' ||
      req.path.startsWith('/docs')
    ) {
      next();
      return;
    }

    const maintenance = await featureFlagsService.isFlagEnabled('MAINTENANCE_MODE');
    if (maintenance) {
      res.status(503).json({
        success: false,
        message: 'Service temporarily unavailable for scheduled maintenance',
        error: {
          code: 'MAINTENANCE_MODE',
          details: [],
        },
        ...(req.requestId ? { meta: { requestId: req.requestId } } : {}),
      });
      return;
    }
    next();
  });

  const exposeApiDocs =
    deps.exposeApiDocs ??
    (deps.environment !== undefined ? runtimeEnvironment !== 'production' : env.EXPOSE_API_DOCS);

  if (exposeApiDocs) {
    const openApiDocument = buildOpenApiDocument(`${env.APP_URL}${env.API_PREFIX}`);

    apiRouter.get('/openapi.json', (_req: Request, res: Response) => {
      res.json(openApiDocument);
    });

    apiRouter.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));
  }

  // Domain Routers
  const authMiddleware = createRequireAuth(deps.sessionResolver);

  const systemInfoHandler = (_req: Request, res: Response) => {
    sendSuccess(
      res,
      {
        service: 'ishaara-backend',
        apiPrefix: env.API_PREFIX,
        environment: runtimeEnvironment,
        processRole: env.PROCESS_ROLE,
        providers: providerStatusSummary,
      },
      'ISHAARA API Phase 6 active',
    );
  };

  if (runtimeEnvironment === 'production') {
    apiRouter.get(
      '/system/info',
      authMiddleware,
      requirePlatformPermission('platform:observability:read'),
      systemInfoHandler,
    );
  } else {
    apiRouter.get('/system/info', systemInfoHandler);
  }

  apiRouter.use('/users', createUsersRouter({ authMiddleware }));
  apiRouter.use('/passengers', createPassengersRouter({ authMiddleware }));
  apiRouter.use('/drivers', createDriversRouter({ authMiddleware }));
  apiRouter.use('/agencies', createAgenciesRouter({ authMiddleware }));
  apiRouter.use('/agencies', createAgencyMembersRouter({ authMiddleware }));
  apiRouter.use('/agencies', createAgencyInvitationsRouter({ authMiddleware }));
  apiRouter.use('/invitations', createPublicInvitationsRouter({ authMiddleware }));
  apiRouter.use('/documents', createDocumentsRouter({ authMiddleware }));
  apiRouter.use('/verification', createVerificationRouter({ authMiddleware }));
  apiRouter.use('/vehicles', createVehiclesRouter({ authMiddleware }));
  apiRouter.use('/journeys', createJourneyDiscoveryRouter());
  apiRouter.use('/journeys', createJourneyOffersRouter({ authMiddleware }));
  apiRouter.use('/maps', createMapsRouter({ authMiddleware }));
  apiRouter.use('/bookings', createBookingsRouter({ authMiddleware }));
  apiRouter.use('/payments', createPaymentsRouter({ authMiddleware }));
  apiRouter.use('/settlements', createSettlementsRouter({ authMiddleware }));
  apiRouter.use('/tracking', createTrackingRouter({ authMiddleware }));
  apiRouter.use('/conversations', createMessagingRouter({ authMiddleware }));
  apiRouter.use('/sos', createSosRouter({ authMiddleware }));
  apiRouter.use('/ratings', createRatingsRouter({ authMiddleware }));
  apiRouter.use('/support', createSupportRouter({ authMiddleware }));
  apiRouter.use('/notifications', createNotificationsRouter({ authMiddleware }));
  apiRouter.use('/admin', createAdminRouter({ authMiddleware }));
  apiRouter.use('/finance-ops', createFinanceOperationsRouter({ authMiddleware }));
  apiRouter.use('/reconciliation', createReconciliationRouter({ authMiddleware }));
  apiRouter.use('/security-ops', createSecurityOperationsRouter({ authMiddleware }));
  apiRouter.use('/moderation', createModerationRouter({ authMiddleware }));
  apiRouter.use('/analytics', createAnalyticsRouter({ authMiddleware }));
  apiRouter.use('/feature-flags', createFeatureFlagsRouter({ authMiddleware }));
  apiRouter.use('/ops', createOperationalMonitoringRouter({ authMiddleware }));

  app.use(env.API_PREFIX, apiRouter);

  // Centralized 404 & Error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
