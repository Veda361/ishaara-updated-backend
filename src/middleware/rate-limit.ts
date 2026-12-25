import type { Request, Response } from 'express';
import rateLimit, { type Options as RateLimitOptions } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { redisClient } from '../config/redis.js';
import type { ApiErrorResponse } from '../shared/types/api-response.js';

function buildRateLimitResponse(_req: Request, res: Response): void {
  const requestId = res.locals['requestId'] as string | undefined;
  const payload: ApiErrorResponse = {
    success: false,
    message: 'Too many requests, please try again later',
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      details: [],
    },
    ...(requestId ? { meta: { requestId } } : {}),
  };
  res.status(429).json(payload);
}

function createRedisStore(prefix: string): RateLimitOptions['store'] | undefined {
  if (env.NODE_ENV === 'test') {
    return undefined;
  }

  return new RedisStore({
    prefix,
    sendCommand: async (...args: string[]) => {
      const [command, ...rest] = args;
      if (!command) {
        throw new Error('Redis command missing');
      }
      try {
        return (await redisClient.call(command, ...rest)) as
          boolean | number | string | Array<boolean | number | string>;
      } catch (error) {
        logger.warn(
          { err: error, prefix },
          'Rate-limit Redis store error; degrading fail-open via passOnStoreError',
        );
        throw error;
      }
    },
  });
}

function createLimiter(params: {
  prefix: string;
  windowMs: number;
  limit: number;
  maxOverride?: number;
}) {
  const store = createRedisStore(params.prefix);
  return rateLimit({
    windowMs: params.windowMs,
    limit: params.maxOverride ?? params.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    passOnStoreError: true,
    ...(store ? { store } : {}),
    handler: buildRateLimitResponse,
  });
}

export function createApiRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:api:',
    windowMs: 60_000,
    limit: 120,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}

export function createOtpRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:otp:',
    windowMs: 10 * 60_000,
    limit: 5,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}

export function createOtpVerifyRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:otp-verify:',
    windowMs: 10 * 60_000,
    limit: 10,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}

export function createAuthSensitiveRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:auth:',
    windowMs: 5 * 60_000,
    limit: 20,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}

export function createPlatformAdminAuthRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:admin-auth:',
    windowMs: 15 * 60_000,
    limit: 10,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}

export function createSearchRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:search:',
    windowMs: 60_000,
    limit: 30,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}

export function createLocationIngestRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:location:',
    windowMs: 60_000,
    limit: 60,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}

export function createMessageRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:msg:',
    windowMs: 60_000,
    limit: 30,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}

export function createBookingCreateRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:booking:',
    windowMs: 60_000,
    limit: 15,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}

export function createPaymentActionRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:payment:',
    windowMs: 60_000,
    limit: 20,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}

export function createSosTriggerRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:sos:',
    windowMs: 5 * 60_000,
    limit: 10,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}

export function createMapsRateLimiter(limitOverride?: number) {
  return createLimiter({
    prefix: 'ishaara:rl:maps:',
    windowMs: 60_000,
    limit: 60,
    ...(limitOverride !== undefined ? { maxOverride: limitOverride } : {}),
  });
}
