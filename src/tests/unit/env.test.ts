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

const baseValidProdEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  PORT: '3001',
  API_PREFIX: '/api/v1',
  APP_URL: 'https://api.ishaara.app',
  DATABASE_URL: 'postgresql://user:pass@db.ishaara.internal:5432/ishaara_db',
  REDIS_URL: 'rediss://cache.ishaara.internal:6379',
  BETTER_AUTH_SECRET: 'prod-secure-secret-key-at-least-32-characters-long',
  BETTER_AUTH_URL: 'https://api.ishaara.app',
  SMS_PROVIDER: 'twilio',
  SMS_TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
  SMS_TWILIO_AUTH_TOKEN: 'twilio-secret-token-value',
  MAPS_PROVIDER: 'google',
  MAPS_API_KEY: 'google-maps-key',
  PAYMENT_PROVIDER: 'razorpay',
  PAYMENT_PUBLIC_KEY: 'rzp_live_key_id',
  PAYMENT_SECRET_KEY: 'rzp_live_secret_value',
  PAYMENT_WEBHOOK_SECRET: 'rzp_live_webhook_secret_at_least_16',
  LOG_LEVEL: 'info',
  CORS_ALLOWED_ORIGINS:
    'https://app.ishaara.app,https://agency.ishaara.app,https://admin.ishaara.app',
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

  it('requires HTTPS URLs, explicit non-localhost CORS origins, and disables docs by default in production', () => {
    const parsedProd = parseEnv(baseValidProdEnv);
    expect(parsedProd.EXPOSE_API_DOCS).toBe(false);
    expect(parsedProd.AUTH_SESSION_COOKIE_CACHE_ENABLED).toBe(false);
    expect(parsedProd.CORS_ALLOWED_ORIGINS).toEqual([
      'https://app.ishaara.app',
      'https://agency.ishaara.app',
      'https://admin.ishaara.app',
    ]);

    expect(() =>
      parseEnv({
        ...baseValidProdEnv,
        APP_URL: 'http://api.ishaara.app',
      }),
    ).toThrow(/APP_URL must use https/);

    expect(() =>
      parseEnv({
        ...baseValidProdEnv,
        BETTER_AUTH_URL: 'http://api.ishaara.app',
      }),
    ).toThrow(/BETTER_AUTH_URL must use https/);

    expect(() =>
      parseEnv({
        ...baseValidProdEnv,
        CORS_ALLOWED_ORIGINS: undefined,
      }),
    ).toThrow(/CORS_ALLOWED_ORIGINS must be explicitly configured/);

    expect(() =>
      parseEnv({
        ...baseValidProdEnv,
        CORS_ALLOWED_ORIGINS: 'https://localhost:3000',
      }),
    ).toThrow(/must not target localhost/);
  });

  it('validates cookie SameSite and domain settings', () => {
    expect(() =>
      parseEnv({
        ...baseValidEnv,
        AUTH_COOKIE_SAME_SITE: 'none',
      }),
    ).toThrow(/AUTH_COOKIE_SAME_SITE=none requires HTTPS/);

    expect(() =>
      parseEnv({
        ...baseValidProdEnv,
        AUTH_COOKIE_DOMAIN: 'https://ishaara.app',
      }),
    ).toThrow(/AUTH_COOKIE_DOMAIN/);

    const crossSiteProd = parseEnv({
      ...baseValidProdEnv,
      AUTH_COOKIE_SAME_SITE: 'none',
      AUTH_COOKIE_DOMAIN: '.ishaara.app',
    });
    expect(crossSiteProd.AUTH_COOKIE_SAME_SITE).toBe('none');
    expect(crossSiteProd.AUTH_COOKIE_DOMAIN).toBe('.ishaara.app');
  });

  it('validates Neon pooled vs unpooled DATABASE_URL separation and DB reliability defaults in production', () => {
    expect(() =>
      parseEnv({
        ...baseValidProdEnv,
        DATABASE_URL: 'postgresql://user:pass@ep-demo-pooler.us-east-1.aws.neon.tech/neondb',
      }),
    ).toThrow(/DATABASE_URL_UNPOOLED is required/);

    expect(() =>
      parseEnv({
        ...baseValidProdEnv,
        DATABASE_URL: 'postgresql://user:pass@ep-demo-pooler.us-east-1.aws.neon.tech/neondb',
        DATABASE_URL_UNPOOLED:
          'postgresql://user:pass@ep-demo-pooler.us-east-1.aws.neon.tech/neondb',
      }),
    ).toThrow(/direct unpooled/);

    const validNeonProd = parseEnv({
      ...baseValidProdEnv,
      DATABASE_URL: 'postgresql://user:pass@ep-demo-pooler.us-east-1.aws.neon.tech/neondb',
      DATABASE_URL_UNPOOLED: 'postgresql://user:pass@ep-demo.us-east-1.aws.neon.tech/neondb',
      DB_POOL_MAX: '25',
      DB_STATEMENT_TIMEOUT_MS: '12000',
    });
    expect(validNeonProd.DB_POOL_MAX).toBe(25);
    expect(validNeonProd.DB_STATEMENT_TIMEOUT_MS).toBe(12000);
    expect(validNeonProd.DB_TRANSACTION_TIMEOUT_MS).toBe(10000);
  });

  it('validates GOOGLE_MAPS_SERVER_API_KEY and fallback MAPS_API_KEY rules', () => {
    const withServerKey = parseEnv({
      ...baseValidProdEnv,
      MAPS_API_KEY: '',
      GOOGLE_MAPS_SERVER_API_KEY: 'test-server-key-placeholder',
    });
    expect(withServerKey.GOOGLE_MAPS_SERVER_API_KEY).toBe('test-server-key-placeholder');

    expect(() =>
      parseEnv({
        ...baseValidProdEnv,
        MAPS_PROVIDER: 'google',
        MAPS_API_KEY: '',
        GOOGLE_MAPS_SERVER_API_KEY: '',
      }),
    ).toThrow(/GOOGLE_MAPS_SERVER_API_KEY/);

    expect(() =>
      parseEnv({
        ...baseValidProdEnv,
        MAPS_PROVIDER: 'mapbox',
        MAPS_API_KEY: '',
        GOOGLE_MAPS_SERVER_API_KEY: 'server-key-only-for-google',
      }),
    ).toThrow(/MAPS_API_KEY/);
  });

  it('rejects temporary platform admin password auth in production and validates scrypt hash & email config', () => {
    const devDefault = parseEnv(baseValidEnv);
    expect(devDefault.PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED).toBe(false);
    expect(devDefault.PLATFORM_ADMIN_PASSWORD_HASH).toBeUndefined();
    expect(devDefault.PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL).toBeUndefined();

    const validScryptHash = `${'a'.repeat(32)}:${'b'.repeat(128)}`;
    const devEnabled = parseEnv({
      ...baseValidEnv,
      PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED: 'true',
      PLATFORM_ADMIN_PASSWORD_HASH: validScryptHash,
      PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL: 'admin@ishaara.app',
    });
    expect(devEnabled.PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED).toBe(true);
    expect(devEnabled.PLATFORM_ADMIN_PASSWORD_HASH).toBe(validScryptHash);
    expect(devEnabled.PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL).toBe('admin@ishaara.app');

    expect(() =>
      parseEnv({
        ...baseValidProdEnv,
        PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED: 'true',
        PLATFORM_ADMIN_PASSWORD_HASH: validScryptHash,
        PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL: 'admin@ishaara.app',
      }),
    ).toThrow(/PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED is strictly forbidden in production/);

    expect(() =>
      parseEnv({
        ...baseValidEnv,
        PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED: 'true',
        PLATFORM_ADMIN_PASSWORD_HASH: 'plaintext-or-bad-hash',
        PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL: 'admin@ishaara.app',
      }),
    ).toThrow(/PLATFORM_ADMIN_PASSWORD_HASH must be a valid Better Auth scrypt hash/);

    expect(() =>
      parseEnv({
        ...baseValidEnv,
        PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED: 'true',
        PLATFORM_ADMIN_PASSWORD_HASH: validScryptHash,
        PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL: '',
      }),
    ).toThrow(/PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL is required/);

    expect(() =>
      parseEnv({
        ...baseValidEnv,
        PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED: 'true',
        PLATFORM_ADMIN_PASSWORD_HASH: '',
        PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL: 'admin@ishaara.app',
      }),
    ).toThrow(/PLATFORM_ADMIN_PASSWORD_HASH is required/);
  });
});
