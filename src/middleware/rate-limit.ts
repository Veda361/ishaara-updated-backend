import type { Request, Response } from 'express';
import rateLimit, { type Options as RateLimitOptions } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { env } from '../config/env.js';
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
    sendCommand: (...args: string[]) => {
      const [command, ...rest] = args;
      if (!command) {
        return Promise.reject(new Error('Redis command missing'));
      }
      return redisClient.call(command, ...rest) as Promise<
        boolean | number | string | Array<boolean | number | string>
      >;
    },
  });
}

export function createApiRateLimiter() {
  const store = createRedisStore('ishaara:rl:api:');
  return rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    passOnStoreError: true,
    ...(store ? { store } : {}),
    handler: buildRateLimitResponse,
  });
}

export function createOtpRateLimiter() {
  const store = createRedisStore('ishaara:rl:otp:');
  return rateLimit({
    windowMs: 10 * 60_000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    passOnStoreError: true,
    ...(store ? { store } : {}),
    handler: buildRateLimitResponse,
  });
}

export function createSearchRateLimiter() {
  const store = createRedisStore('ishaara:rl:search:');
  return rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    passOnStoreError: true,
    ...(store ? { store } : {}),
    handler: buildRateLimitResponse,
  });
}

export function createLocationIngestRateLimiter() {
  const store = createRedisStore('ishaara:rl:location:');
  return rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    passOnStoreError: true,
    ...(store ? { store } : {}),
    handler: buildRateLimitResponse,
  });
}

export function createMessageRateLimiter() {
  const store = createRedisStore('ishaara:rl:msg:');
  return rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    passOnStoreError: true,
    ...(store ? { store } : {}),
    handler: buildRateLimitResponse,
  });
}
