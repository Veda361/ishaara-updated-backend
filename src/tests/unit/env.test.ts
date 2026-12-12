import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../config/env.js';

const baseValidEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  PORT: '3001',
  API_PREFIX: '/api/v1',
  APP_URL: 'http://localhost:3001',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/ishaara_db',
  REDIS_URL: 'redis://localhost:6379',
  BETTER_AUTH_SECRET: 'a-secure-development-secret-with-more-than-32-chars',
  BETTER_AUTH_URL: 'http://localhost:3001',
  SMS_PROVIDER: 'disabled',
  LOG_LEVEL: 'info',
  CORS_ALLOWED_ORIGINS: 'http://localhost:3000,http://localhost:5173',
};

describe('Environment configuration validation', () => {
  it('parses a valid development configuration and splits CORS origins', () => {
    const parsed = parseEnv(baseValidEnv);

    expect(parsed.NODE_ENV).toBe('development');
    expect(parsed.PORT).toBe(3001);
    expect(parsed.CORS_ALLOWED_ORIGINS).toEqual(['http://localhost:3000', 'http://localhost:5173']);
  });

  it('rejects missing DATABASE_URL or short BETTER_AUTH_SECRET', () => {
    expect(() =>
      parseEnv({
        ...baseValidEnv,
        DATABASE_URL: '',
      }),
    ).toThrow(/DATABASE_URL/);

    expect(() =>
      parseEnv({
        ...baseValidEnv,
        BETTER_AUTH_SECRET: 'short',
      }),
    ).toThrow(/BETTER_AUTH_SECRET/);
  });

  it('forbids console-dev SMS_PROVIDER and wildcard CORS in production', () => {
    expect(() =>
      parseEnv({
        ...baseValidEnv,
        NODE_ENV: 'production',
        SMS_PROVIDER: 'console-dev',
      }),
    ).toThrow(/console-dev/);

    expect(() =>
      parseEnv({
        ...baseValidEnv,
        NODE_ENV: 'production',
        CORS_ALLOWED_ORIGINS: '*',
      }),
    ).toThrow(/Wildcard/);
  });

  it('requires provider credentials when an external provider is enabled', () => {
    expect(() =>
      parseEnv({
        ...baseValidEnv,
        SMS_PROVIDER: 'twilio',
        SMS_API_KEY: '',
      }),
    ).toThrow(/SMS_API_KEY/);

    expect(() =>
      parseEnv({
        ...baseValidEnv,
        PAYMENT_PROVIDER: 'razorpay',
      }),
    ).toThrow(/PAYMENT_SECRET_KEY/);
  });

  it('allows mock-dev MAPS_PROVIDER in development/test and forbids it in production', () => {
    const devParsed = parseEnv({
      ...baseValidEnv,
      NODE_ENV: 'development',
      MAPS_PROVIDER: 'mock-dev',
      MAPS_API_KEY: '',
    });
    expect(devParsed.MAPS_PROVIDER).toBe('mock-dev');
    expect(devParsed.MAPS_API_KEY).toBeUndefined();

    expect(() =>
      parseEnv({
        ...baseValidEnv,
        NODE_ENV: 'production',
        MAPS_PROVIDER: 'mock-dev',
        MAPS_API_KEY: '',
      }),
    ).toThrow(/mock-dev MAPS_PROVIDER/);
  });
});
