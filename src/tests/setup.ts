import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import dotenv from 'dotenv';

function loadTestLocalEnv(): Record<string, string> {
  const testEnvPath = resolve(process.cwd(), '.env.test.local');
  if (!existsSync(testEnvPath)) {
    return {};
  }
  return dotenv.parse(readFileSync(testEnvPath, 'utf8'));
}

export function assertSafeTestDatabaseUrl(connectionString: string): void {
  let parsed: URL;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error(`Invalid test database URL: ${connectionString}`);
  }

  const allowedHosts = new Set(['localhost', '127.0.0.1', '::1', 'postgres-test']);
  const hostname = parsed.hostname.toLowerCase();
  if (!allowedHosts.has(hostname)) {
    throw new Error(
      `Refusing to run tests against non-local database host "${parsed.hostname}". Only local isolated test hosts are allowed.`,
    );
  }

  const databaseName = parsed.pathname.replace(/^\//, '');
  if (!databaseName.endsWith('_test')) {
    throw new Error(
      `Refusing to run tests against database "${databaseName}". Test database name must end with "_test".`,
    );
  }
}

const DEFAULT_TEST_DATABASE_URL =
  'postgresql://ishaara_test:ishaara_test_password_local@127.0.0.1:5433/ishaara_test?schema=public';
const DEFAULT_TEST_REDIS_URL = 'redis://localhost:6379/1';

const localTestEnv = loadTestLocalEnv();

const testDatabaseUrl =
  process.env['TEST_DATABASE_URL'] ||
  localTestEnv['TEST_DATABASE_URL'] ||
  DEFAULT_TEST_DATABASE_URL;
const testDatabaseUrlUnpooled =
  process.env['TEST_DATABASE_URL_UNPOOLED'] ||
  localTestEnv['TEST_DATABASE_URL_UNPOOLED'] ||
  testDatabaseUrl;
const testRedisUrl =
  process.env['TEST_REDIS_URL'] || localTestEnv['TEST_REDIS_URL'] || DEFAULT_TEST_REDIS_URL;

assertSafeTestDatabaseUrl(testDatabaseUrl);
assertSafeTestDatabaseUrl(testDatabaseUrlUnpooled);

process.env['NODE_ENV'] = 'test';
process.env['PORT'] = '3001';
process.env['API_PREFIX'] = '/api/v1';
process.env['APP_URL'] = 'http://localhost:3001';
process.env['DATABASE_URL'] = testDatabaseUrl;
process.env['DATABASE_URL_UNPOOLED'] = testDatabaseUrlUnpooled;
process.env['REDIS_URL'] = testRedisUrl;
process.env['BETTER_AUTH_SECRET'] = 'test-only-secret-key-at-least-32-characters-long';
process.env['BETTER_AUTH_URL'] = 'http://localhost:3001';
process.env['SMS_PROVIDER'] = 'console-dev';
process.env['MAPS_PROVIDER'] = 'mock-dev';
process.env['STORAGE_PROVIDER'] = 'disabled';
process.env['EMAIL_PROVIDER'] = 'disabled';
process.env['PAYMENT_PROVIDER'] = 'mock-dev';
process.env['PAYMENT_WEBHOOK_SECRET'] = 'test-payment-webhook-secret-at-least-32-chars';
process.env['DOCUMENT_VERIFICATION_PROVIDER'] = 'disabled';
process.env['GOOGLE_CLIENT_ID'] = '';
process.env['GOOGLE_CLIENT_SECRET'] = '';
process.env['PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED'] = 'false';
process.env['PLATFORM_ADMIN_PASSWORD_HASH'] = '';
process.env['PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL'] = '';
process.env['LOG_LEVEL'] = 'silent';
process.env['CORS_ALLOWED_ORIGINS'] = 'http://localhost:3000';
