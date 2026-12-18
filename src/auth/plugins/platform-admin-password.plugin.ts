import { APIError, createAuthEndpoint, createAuthMiddleware, formCsrfMiddleware } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { parseUserOutput } from 'better-auth/db';
import type { BetterAuthPlugin } from 'better-auth/types';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors/app-error.js';
import {
  platformAdminPasswordService,
  type PlatformAdminPasswordService,
} from '../platform-admin-password.service.js';

const signInBodySchema = z.object({
  password: z.string().min(1).max(256),
  email: z.string().trim().min(1).max(320).optional(),
});

function extractOriginFromReferer(refererHeader: string): string | null {
  try {
    return new URL(refererHeader).origin;
  } catch {
    return null;
  }
}

function isTrustedOrigin(origin: string, trustedOrigins: readonly string[]): boolean {
  return trustedOrigins.includes(origin);
}

/**
 * Strict CSRF & Origin middleware enforced in all environments (including test),
 * preventing cross-site form submissions, untrusted Origins/Referers, and
 * cookie-authenticated requests lacking a trusted Origin/Referer.
 */
export const platformAdminCsrfAndOriginMiddleware = createAuthMiddleware((ctx) => {
  const req = ctx.request;
  if (!req) {
    return Promise.resolve();
  }

  const headers = req.headers;
  const contentType = (headers.get('content-type') ?? '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw APIError.from('UNSUPPORTED_MEDIA_TYPE', {
      code: 'CSRF_INVALID_CONTENT_TYPE',
      message: 'Content-Type must be application/json',
    });
  }

  const secFetchSite = headers.get('sec-fetch-site')?.toLowerCase();
  if (secFetchSite === 'cross-site') {
    throw APIError.from('FORBIDDEN', {
      code: 'CROSS_SITE_REQUEST_BLOCKED',
      message: 'Cross-site requests are blocked for platform admin authentication',
    });
  }

  const trustedOrigins =
    Array.isArray(ctx.context.trustedOrigins) && ctx.context.trustedOrigins.length > 0
      ? ctx.context.trustedOrigins
      : env.CORS_ALLOWED_ORIGINS;
  const originHeader = headers.get('origin');
  const refererHeader = headers.get('referer');

  if (originHeader !== null) {
    if (originHeader === 'null') {
      throw APIError.from('FORBIDDEN', {
        code: 'MISSING_OR_NULL_ORIGIN',
        message: 'Null origin is not allowed',
      });
    }
    if (!isTrustedOrigin(originHeader, trustedOrigins)) {
      throw APIError.from('FORBIDDEN', {
        code: 'INVALID_ORIGIN',
        message: 'Origin is not allowed',
      });
    }
  }

  if (refererHeader !== null) {
    const refererOrigin = extractOriginFromReferer(refererHeader);
    if (!refererOrigin || !isTrustedOrigin(refererOrigin, trustedOrigins)) {
      throw APIError.from('FORBIDDEN', {
        code: 'INVALID_ORIGIN',
        message: 'Referer origin is not allowed',
      });
    }
  }

  if (headers.has('cookie') && originHeader === null && refererHeader === null) {
    throw APIError.from('FORBIDDEN', {
      code: 'MISSING_OR_NULL_ORIGIN',
      message: 'Origin or Referer header is required for cookie-authenticated requests',
    });
  }

  return Promise.resolve();
});

function mapAppErrorToApiError(error: AppError): APIError {
  if (error.statusCode === 401) {
    return APIError.from('UNAUTHORIZED', {
      code: error.code,
      message: error.message,
    });
  }
  if (error.statusCode === 403) {
    return APIError.from('FORBIDDEN', {
      code: error.code,
      message: error.message,
    });
  }
  if (error.statusCode === 429) {
    return APIError.from('TOO_MANY_REQUESTS', {
      code: error.code,
      message: error.message,
    });
  }
  return APIError.from('BAD_REQUEST', {
    code: error.code,
    message: error.message,
  });
}

export function platformAdminPasswordAuth(
  service: PlatformAdminPasswordService = platformAdminPasswordService,
): BetterAuthPlugin {
  return {
    id: 'platform-admin-password-auth',
    endpoints: {
      signInPlatformAdminPassword: createAuthEndpoint(
        '/platform-admin/sign-in',
        {
          method: 'POST',
          use: [formCsrfMiddleware, platformAdminCsrfAndOriginMiddleware],
          body: signInBodySchema,
          metadata: {
            allowedMediaTypes: ['application/json'],
          },
        },
        async (ctx) => {
          const requestHeaders = ctx.request?.headers;
          const ipAddress =
            requestHeaders?.get('x-forwarded-for')?.split(',')[0]?.trim() ??
            requestHeaders?.get('x-real-ip') ??
            null;
          const requestId = requestHeaders?.get('x-request-id') ?? null;

          let authResult;
          try {
            authResult = await service.authenticate({
              password: ctx.body.password,
              ...(ctx.body.email ? { email: ctx.body.email } : {}),
              ipAddress,
              requestId,
            });
          } catch (error) {
            if (error instanceof AppError) {
              throw mapAppErrorToApiError(error);
            }
            throw error;
          }

          const session = await ctx.context.internalAdapter.createSession(authResult.user.id);

          const userForCookie = {
            id: authResult.user.id,
            email: authResult.user.email,
            emailVerified: authResult.user.emailVerified,
            name: authResult.user.name,
            image: authResult.user.image,
            phoneNumber: authResult.user.phoneNumber,
            phoneNumberVerified: authResult.user.phoneNumberVerified,
            globalRole: authResult.user.globalRole,
            accountStatus: authResult.user.accountStatus,
            isActive: authResult.user.isActive,
            isPlatformReviewer: authResult.user.isPlatformReviewer,
            createdAt: authResult.user.createdAt,
            updatedAt: authResult.user.updatedAt,
          };

          await setSessionCookie(ctx, {
            session,
            user: userForCookie,
          });

          await service.recordLoginSuccess({
            userId: authResult.user.id,
            sessionId: session.id,
            roles: authResult.roles,
            credentialSource: authResult.credentialSource,
            ipAddress,
            requestId,
          });

          return ctx.json({
            status: true,
            user: parseUserOutput(ctx.context.options, userForCookie),
            session: {
              id: session.id,
              expiresAt: session.expiresAt,
            },
          });
        },
      ),
    },
  };
}
