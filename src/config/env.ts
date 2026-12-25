import dotenv from 'dotenv';
import { z } from 'zod';

if (process.env['NODE_ENV'] !== 'test') {
  dotenv.config({
    quiet: true,
    override: process.env['NODE_ENV'] !== 'production',
  });
}

const optionalNonEmpty = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().min(1).optional(),
);

const booleanFromEnv = z.preprocess((val) => {
  if (typeof val === 'string') {
    const normalized = val.trim().toLowerCase();
    if (normalized === 'true') {
      return true;
    }
    if (normalized === 'false') {
      return false;
    }
  }
  return val;
}, z.boolean());

const optionalBooleanFromEnv = z.preprocess((val) => {
  if (val === undefined || (typeof val === 'string' && val.trim() === '')) {
    return undefined;
  }
  if (typeof val === 'string') {
    const normalized = val.trim().toLowerCase();
    if (normalized === 'true') {
      return true;
    }
    if (normalized === 'false') {
      return false;
    }
  }
  return val;
}, z.boolean().optional());

const DEFAULT_DEV_CORS_ORIGINS =
  'http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003,http://localhost:3004';

function parseUrlSafely(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isLoopbackOrLocalHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.localhost')
  );
}

function isPoolerConnectionUrl(connectionString: string): boolean {
  const parsed = parseUrlSafely(connectionString);
  if (!parsed) {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  const pgbouncerFlag = parsed.searchParams.get('pgbouncer')?.toLowerCase() === 'true';
  return hostname.includes('-pooler.') || pgbouncerFlag;
}

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    API_PREFIX: z
      .string()
      .trim()
      .refine((val) => val.startsWith('/'), { error: 'API_PREFIX must start with /' })
      .default('/api/v1'),
    APP_URL: z.url().default('http://localhost:3001'),

    // Database
    DATABASE_URL: z
      .string()
      .min(1, 'DATABASE_URL is required')
      .refine((val) => val.startsWith('postgresql://') || val.startsWith('postgres://'), {
        error: 'DATABASE_URL must be a PostgreSQL connection URI',
      }),
    DATABASE_URL_UNPOOLED: optionalNonEmpty,
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
    DB_POOL_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
    DB_POOL_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(15_000),
    DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(15_000),
    DB_QUERY_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(15_000),
    DB_TRANSACTION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),
    DB_TRANSACTION_MAX_WAIT_MS: z.coerce.number().int().min(500).max(30_000).default(5_000),
    DB_LOCK_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(5_000),
    DB_CONNECT_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
    DB_CONNECT_RETRY_BASE_MS: z.coerce.number().int().min(50).max(10_000).default(1_000),
    DB_STARTUP_PROBE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),

    // Redis
    REDIS_URL: z
      .string()
      .min(1, 'REDIS_URL is required')
      .refine((val) => val.startsWith('redis://') || val.startsWith('rediss://'), {
        error: 'REDIS_URL must be a Redis connection URI',
      }),

    // Authentication
    BETTER_AUTH_SECRET: z
      .string()
      .min(32, 'BETTER_AUTH_SECRET must be at least 32 characters long'),
    BETTER_AUTH_URL: z.url().default('http://localhost:3001'),
    AUTH_COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    AUTH_COOKIE_DOMAIN: optionalNonEmpty,
    AUTH_SESSION_COOKIE_CACHE_ENABLED: booleanFromEnv.default(false),
    GOOGLE_CLIENT_ID: optionalNonEmpty,
    GOOGLE_CLIENT_SECRET: optionalNonEmpty,

    // Temporary Platform Admin Password-Only Auth (development/staging only; forbidden in production)
    PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED: booleanFromEnv.default(false),
    PLATFORM_ADMIN_PASSWORD_HASH: optionalNonEmpty,
    PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL: optionalNonEmpty,

    // OTP / SMS
    SMS_PROVIDER: z.enum(['disabled', 'console-dev', 'twilio', 'msg91']).default('disabled'),
    SMS_API_KEY: optionalNonEmpty,
    SMS_SENDER_ID: z.string().trim().min(1).default('ISHAARA'),
    SMS_TWILIO_ACCOUNT_SID: optionalNonEmpty,
    SMS_TWILIO_AUTH_TOKEN: optionalNonEmpty,
    SMS_TWILIO_FROM: optionalNonEmpty,
    OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(600).default(60),

    // Email
    EMAIL_PROVIDER: z.enum(['disabled', 'smtp', 'resend', 'ses']).default('disabled'),
    EMAIL_FROM: z.preprocess(
      (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
      z
        .string()
        .trim()
        .refine(
          (val) => {
            const bracketMatch = /^.+<([^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>$/.exec(val);
            const emailPart = bracketMatch?.[1] ?? val;
            return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailPart);
          },
          { error: 'EMAIL_FROM must be a valid email address or "Name <email@domain>"' },
        )
        .optional(),
    ),
    EMAIL_API_KEY: optionalNonEmpty,

    // Push Notifications (Phase 6)
    PUSH_PROVIDER: z.enum(['disabled', 'fcm', 'apns', 'hybrid']).default('disabled'),
    FCM_SERVICE_ACCOUNT_PATH: optionalNonEmpty,
    FCM_PROJECT_ID: optionalNonEmpty,
    FCM_CLIENT_EMAIL: optionalNonEmpty,
    FCM_PRIVATE_KEY: optionalNonEmpty,
    FIREBASE_WEB_API_KEY: optionalNonEmpty,
    FIREBASE_WEB_AUTH_DOMAIN: optionalNonEmpty,
    FIREBASE_WEB_STORAGE_BUCKET: optionalNonEmpty,
    FIREBASE_WEB_MESSAGING_SENDER_ID: optionalNonEmpty,
    FIREBASE_WEB_APP_ID: optionalNonEmpty,
    FIREBASE_WEB_MEASUREMENT_ID: optionalNonEmpty,
    FIREBASE_WEB_VAPID_KEY: optionalNonEmpty,
    APNS_KEY_ID: optionalNonEmpty,
    APNS_TEAM_ID: optionalNonEmpty,
    APNS_BUNDLE_ID: optionalNonEmpty,
    APNS_PRIVATE_KEY: optionalNonEmpty,
    APNS_USE_SANDBOX: booleanFromEnv.default(true),

    // Storage (S3-compatible / Supabase S3)
    STORAGE_PROVIDER: z.enum(['disabled', 's3', 'minio', 'supabase']).default('disabled'),
    STORAGE_BUCKET: optionalNonEmpty,
    STORAGE_REGION: z.string().trim().default('ap-south-1'),
    STORAGE_ENDPOINT: optionalNonEmpty,
    STORAGE_ACCESS_KEY: optionalNonEmpty,
    STORAGE_SECRET_KEY: optionalNonEmpty,
    STORAGE_SIGNED_URL_EXPIRES_IN: z.coerce.number().int().min(30).max(900).default(300),
    STORAGE_MAX_FILE_SIZE_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(25 * 1024 * 1024)
      .default(10 * 1024 * 1024),

    // Invitations
    INVITATION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(72),

    // Maps & Routing
    MAPS_PROVIDER: z.enum(['disabled', 'mock-dev', 'google', 'mapbox']).default('disabled'),
    GOOGLE_MAPS_SERVER_API_KEY: optionalNonEmpty,
    MAPS_API_KEY: optionalNonEmpty,
    MAPS_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(5_000),

    // Payments & Financial Configuration
    PAYMENT_PROVIDER: z.enum(['disabled', 'mock-dev', 'razorpay', 'stripe']).default('disabled'),
    PAYMENT_PUBLIC_KEY: optionalNonEmpty,
    PAYMENT_SECRET_KEY: optionalNonEmpty,
    PAYMENT_WEBHOOK_SECRET: optionalNonEmpty,
    SEAT_RESERVATION_TTL_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
    PLATFORM_COMMISSION_BPS: z.coerce.number().int().min(0).max(5000).default(1000),
    AGENCY_COMMISSION_BPS: z.coerce.number().int().min(0).max(5000).default(1500),

    // Document Verification
    DOCUMENT_VERIFICATION_PROVIDER: z.enum(['disabled', 'digilocker']).default('disabled'),
    DIGILOCKER_CLIENT_ID: optionalNonEmpty,
    DIGILOCKER_CLIENT_SECRET: optionalNonEmpty,

    // Realtime Tracking & Safety
    TRACKING_REDIS_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(600),
    TRACKING_MAX_STALE_SECONDS: z.coerce.number().int().min(10).max(900).default(120),
    TRACKING_MAX_ACCURACY_METERS: z.coerce.number().min(10).max(2000).default(500),
    TRACKING_HISTORY_RETENTION_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    TRACKING_PERSIST_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(300).default(15),
    SOS_ESCALATION_DELAY_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

    // Security, Observability & Worker Separation (Phase 6)
    PROCESS_ROLE: z.enum(['all', 'api', 'worker']).default('all'),
    WORKER_HEARTBEAT_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(300).default(30),
    AUDIT_LOG_RETENTION_DAYS: z.coerce.number().int().min(30).max(3650).default(365),
    SECURITY_ALERT_RETENTION_DAYS: z.coerce.number().int().min(7).max(3650).default(180),

    // Documentation Exposure (disabled by default in production unless explicitly enabled)
    EXPOSE_API_DOCS: optionalBooleanFromEnv,

    // Logging
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    // CORS
    CORS_ALLOWED_ORIGINS: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    const resolvedOrigins = (
      data.CORS_ALLOWED_ORIGINS !== undefined
        ? data.CORS_ALLOWED_ORIGINS
        : data.NODE_ENV === 'production'
          ? ''
          : DEFAULT_DEV_CORS_ORIGINS
    )
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);

    if (data.NODE_ENV === 'production') {
      const appUrl = parseUrlSafely(data.APP_URL);
      if (!appUrl || appUrl.protocol !== 'https:') {
        ctx.addIssue({
          code: 'custom',
          path: ['APP_URL'],
          message: 'APP_URL must use https:// in production',
        });
      } else if (isLoopbackOrLocalHostname(appUrl.hostname)) {
        ctx.addIssue({
          code: 'custom',
          path: ['APP_URL'],
          message: 'APP_URL must not target localhost or loopback hosts in production',
        });
      }

      const authUrl = parseUrlSafely(data.BETTER_AUTH_URL);
      if (!authUrl || authUrl.protocol !== 'https:') {
        ctx.addIssue({
          code: 'custom',
          path: ['BETTER_AUTH_URL'],
          message: 'BETTER_AUTH_URL must use https:// in production',
        });
      } else if (isLoopbackOrLocalHostname(authUrl.hostname)) {
        ctx.addIssue({
          code: 'custom',
          path: ['BETTER_AUTH_URL'],
          message: 'BETTER_AUTH_URL must not target localhost or loopback hosts in production',
        });
      }

      if (resolvedOrigins.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ALLOWED_ORIGINS'],
          message: 'CORS_ALLOWED_ORIGINS must be explicitly configured in production',
        });
      }
      if (resolvedOrigins.includes('*')) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ALLOWED_ORIGINS'],
          message: 'Wildcard (*) origin is not permitted in production CORS_ALLOWED_ORIGINS',
        });
      }
      for (const origin of resolvedOrigins) {
        if (origin === '*') {
          continue;
        }
        const parsedOrigin = parseUrlSafely(origin);
        if (!parsedOrigin || parsedOrigin.protocol !== 'https:') {
          ctx.addIssue({
            code: 'custom',
            path: ['CORS_ALLOWED_ORIGINS'],
            message: `Production CORS origin "${origin}" must use https://`,
          });
        } else if (isLoopbackOrLocalHostname(parsedOrigin.hostname)) {
          ctx.addIssue({
            code: 'custom',
            path: ['CORS_ALLOWED_ORIGINS'],
            message: `Production CORS origin "${origin}" must not target localhost or loopback hosts`,
          });
        }
      }

      if (isPoolerConnectionUrl(data.DATABASE_URL) && !data.DATABASE_URL_UNPOOLED) {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_URL_UNPOOLED'],
          message:
            'DATABASE_URL_UNPOOLED is required when DATABASE_URL targets a pooled PgBouncer/Neon endpoint in production',
        });
      }

      if (data.DATABASE_URL_UNPOOLED && isPoolerConnectionUrl(data.DATABASE_URL_UNPOOLED)) {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_URL_UNPOOLED'],
          message:
            'DATABASE_URL_UNPOOLED must target a direct unpooled PostgreSQL endpoint, not a pooler',
        });
      }
    }

    if (
      data.AUTH_COOKIE_SAME_SITE === 'none' &&
      data.NODE_ENV !== 'production' &&
      !data.APP_URL.startsWith('https://')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_COOKIE_SAME_SITE'],
        message: 'AUTH_COOKIE_SAME_SITE=none requires HTTPS APP_URL and secure cookies',
      });
    }

    if (data.AUTH_COOKIE_DOMAIN) {
      if (/[/:\\\s]/.test(data.AUTH_COOKIE_DOMAIN) || data.AUTH_COOKIE_DOMAIN.includes('://')) {
        ctx.addIssue({
          code: 'custom',
          path: ['AUTH_COOKIE_DOMAIN'],
          message: 'AUTH_COOKIE_DOMAIN must be a valid hostname/domain without protocol or port',
        });
      }
    }

    if (data.NODE_ENV === 'production' && data.SMS_PROVIDER === 'console-dev') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message: 'console-dev SMS_PROVIDER is strictly forbidden in production',
      });
    }

    if (data.NODE_ENV === 'production' && data.PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED) {
      ctx.addIssue({
        code: 'custom',
        path: ['PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED'],
        message: 'PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED is strictly forbidden in production',
      });
    }

    if (
      data.PLATFORM_ADMIN_PASSWORD_HASH &&
      !/^[0-9a-f]{32}:[0-9a-f]{128}$/i.test(data.PLATFORM_ADMIN_PASSWORD_HASH)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['PLATFORM_ADMIN_PASSWORD_HASH'],
        message:
          'PLATFORM_ADMIN_PASSWORD_HASH must be a valid Better Auth scrypt hash (<32-hex-salt>:<128-hex-key>)',
      });
    }

    if (
      data.PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL &&
      !z.email().safeParse(data.PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL.trim()).success
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL'],
        message: 'PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL must be a valid email address',
      });
    }

    if (data.PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED && data.NODE_ENV !== 'production') {
      if (!data.PLATFORM_ADMIN_PASSWORD_HASH) {
        ctx.addIssue({
          code: 'custom',
          path: ['PLATFORM_ADMIN_PASSWORD_HASH'],
          message:
            'PLATFORM_ADMIN_PASSWORD_HASH is required when PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED is true',
        });
      }
      if (!data.PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL) {
        ctx.addIssue({
          code: 'custom',
          path: ['PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL'],
          message:
            'PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL is required when PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED is true',
        });
      }
    }

    if (
      data.NODE_ENV === 'production' &&
      data.BETTER_AUTH_SECRET.includes('replace-with-secure-random-secret')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['BETTER_AUTH_SECRET'],
        message: 'BETTER_AUTH_SECRET must not use the example placeholder in production',
      });
    }

    if (
      (data.GOOGLE_CLIENT_ID && !data.GOOGLE_CLIENT_SECRET) ||
      (!data.GOOGLE_CLIENT_ID && data.GOOGLE_CLIENT_SECRET)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_CLIENT_ID'],
        message:
          'Both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set to enable Google OAuth',
      });
    }

    if (data.SMS_PROVIDER === 'msg91' && !data.SMS_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_API_KEY'],
        message: 'SMS_API_KEY is required when SMS_PROVIDER is msg91',
      });
    }

    if (data.SMS_PROVIDER === 'twilio') {
      if (!data.SMS_TWILIO_ACCOUNT_SID) {
        ctx.addIssue({
          code: 'custom',
          path: ['SMS_TWILIO_ACCOUNT_SID'],
          message: 'SMS_TWILIO_ACCOUNT_SID is required when SMS_PROVIDER is twilio',
        });
      }
      if (!data.SMS_TWILIO_AUTH_TOKEN && !data.SMS_API_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['SMS_API_KEY'],
          message: 'SMS_API_KEY or SMS_TWILIO_AUTH_TOKEN is required when SMS_PROVIDER is twilio',
        });
      }
    }

    if (data.EMAIL_PROVIDER !== 'disabled' && !data.EMAIL_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_API_KEY'],
        message: `EMAIL_API_KEY is required when EMAIL_PROVIDER is ${data.EMAIL_PROVIDER}`,
      });
    }

    if (data.EMAIL_PROVIDER === 'resend' && !data.EMAIL_FROM) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_FROM'],
        message: 'EMAIL_FROM is required when EMAIL_PROVIDER is resend',
      });
    }

    if (data.PUSH_PROVIDER === 'fcm' || data.PUSH_PROVIDER === 'hybrid') {
      const hasInlineFcm = Boolean(
        data.FCM_PROJECT_ID && data.FCM_CLIENT_EMAIL && data.FCM_PRIVATE_KEY,
      );
      if (!hasInlineFcm && !data.FCM_SERVICE_ACCOUNT_PATH) {
        ctx.addIssue({
          code: 'custom',
          path: ['FCM_PROJECT_ID'],
          message:
            'Either FCM_SERVICE_ACCOUNT_PATH or (FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY) is required when FCM push is enabled',
        });
      }
    }

    if (data.PUSH_PROVIDER === 'apns' || data.PUSH_PROVIDER === 'hybrid') {
      if (
        !data.APNS_KEY_ID ||
        !data.APNS_TEAM_ID ||
        !data.APNS_BUNDLE_ID ||
        !data.APNS_PRIVATE_KEY
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['APNS_KEY_ID'],
          message:
            'APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID, and APNS_PRIVATE_KEY are required when APNs push is enabled',
        });
      }
    }

    if (data.STORAGE_PROVIDER !== 'disabled') {
      if (!data.STORAGE_BUCKET) {
        ctx.addIssue({
          code: 'custom',
          path: ['STORAGE_BUCKET'],
          message: 'STORAGE_BUCKET is required when STORAGE_PROVIDER is enabled',
        });
      }
      if (!data.STORAGE_ACCESS_KEY || !data.STORAGE_SECRET_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['STORAGE_ACCESS_KEY'],
          message: 'STORAGE_ACCESS_KEY and STORAGE_SECRET_KEY are required when storage is enabled',
        });
      }
      if (
        (data.STORAGE_PROVIDER === 'supabase' || data.STORAGE_PROVIDER === 'minio') &&
        !data.STORAGE_ENDPOINT
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['STORAGE_ENDPOINT'],
          message: `STORAGE_ENDPOINT is required when STORAGE_PROVIDER is ${data.STORAGE_PROVIDER}`,
        });
      }
    }

    if (data.NODE_ENV === 'production' && data.MAPS_PROVIDER === 'mock-dev') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAPS_PROVIDER'],
        message: 'mock-dev MAPS_PROVIDER is strictly forbidden in production',
      });
    }

    if (data.MAPS_PROVIDER === 'google' && !data.GOOGLE_MAPS_SERVER_API_KEY && !data.MAPS_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_MAPS_SERVER_API_KEY'],
        message:
          'GOOGLE_MAPS_SERVER_API_KEY (or MAPS_API_KEY) is required when MAPS_PROVIDER is google',
      });
    }

    if (data.MAPS_PROVIDER === 'mapbox' && !data.MAPS_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_MAPS_SERVER_API_KEY'],
        message:
          'GOOGLE_MAPS_SERVER_API_KEY (or MAPS_API_KEY) is required when MAPS_PROVIDER is google',
      });
    }

    if (data.MAPS_PROVIDER === 'mapbox' && !data.MAPS_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['MAPS_API_KEY'],
        message: 'MAPS_API_KEY is required when MAPS_PROVIDER is mapbox',
      });
    }

    if (data.NODE_ENV === 'production' && data.PAYMENT_PROVIDER === 'mock-dev') {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENT_PROVIDER'],
        message: 'mock-dev PAYMENT_PROVIDER is strictly forbidden in production',
      });
    }

    if (data.PAYMENT_PROVIDER === 'razorpay' || data.PAYMENT_PROVIDER === 'stripe') {
      if (data.PAYMENT_PROVIDER === 'razorpay' && !data.PAYMENT_PUBLIC_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['PAYMENT_PUBLIC_KEY'],
          message: 'PAYMENT_PUBLIC_KEY is required when PAYMENT_PROVIDER is razorpay',
        });
      }
      if (!data.PAYMENT_SECRET_KEY || !data.PAYMENT_WEBHOOK_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['PAYMENT_SECRET_KEY'],
          message:
            'PAYMENT_SECRET_KEY and PAYMENT_WEBHOOK_SECRET are required when payments are enabled',
        });
      }
    }

    if (data.DOCUMENT_VERIFICATION_PROVIDER === 'digilocker') {
      if (!data.DIGILOCKER_CLIENT_ID || !data.DIGILOCKER_CLIENT_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['DIGILOCKER_CLIENT_ID'],
          message:
            'DIGILOCKER_CLIENT_ID and DIGILOCKER_CLIENT_SECRET are required when DigiLocker is enabled',
        });
      }
    }
  })
  .transform((data) => {
    const corsOrigins = (
      data.CORS_ALLOWED_ORIGINS !== undefined
        ? data.CORS_ALLOWED_ORIGINS
        : data.NODE_ENV === 'production'
          ? ''
          : DEFAULT_DEV_CORS_ORIGINS
    )
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);

    return {
      ...data,
      CORS_ALLOWED_ORIGINS: corsOrigins,
      EXPOSE_API_DOCS: data.EXPOSE_API_DOCS ?? data.NODE_ENV !== 'production',
    };
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(rawEnv: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'ENV'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return result.data;
}

export const env: Env = parseEnv(process.env);
