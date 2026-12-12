import dotenv from 'dotenv';
import { z } from 'zod';

if (process.env['NODE_ENV'] !== 'test') {
  dotenv.config({ quiet: true });
}

const optionalNonEmpty = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().min(1).optional(),
);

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
    GOOGLE_CLIENT_ID: optionalNonEmpty,
    GOOGLE_CLIENT_SECRET: optionalNonEmpty,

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
    APNS_USE_SANDBOX: z
      .preprocess((val) => {
        if (typeof val === 'string') {
          return val.trim().toLowerCase() === 'true';
        }
        return val;
      }, z.boolean())
      .default(true),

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
    TRACKING_HISTORY_RETENTION_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    TRACKING_PERSIST_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(300).default(15),
    SOS_ESCALATION_DELAY_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

    // Security, Observability & Worker Separation (Phase 6)
    PROCESS_ROLE: z.enum(['all', 'api', 'worker']).default('all'),
    WORKER_HEARTBEAT_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(300).default(30),
    AUDIT_LOG_RETENTION_DAYS: z.coerce.number().int().min(30).max(3650).default(365),
    SECURITY_ALERT_RETENTION_DAYS: z.coerce.number().int().min(7).max(3650).default(180),

    // Logging
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    // CORS
    CORS_ALLOWED_ORIGINS: z
      .string()
      .default(
        'http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003,http://localhost:3004',
      )
      .transform((val) =>
        val
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && data.SMS_PROVIDER === 'console-dev') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message: 'console-dev SMS_PROVIDER is strictly forbidden in production',
      });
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

    if (data.NODE_ENV === 'production' && data.CORS_ALLOWED_ORIGINS.includes('*')) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ALLOWED_ORIGINS'],
        message: 'Wildcard (*) origin is not permitted in production CORS_ALLOWED_ORIGINS',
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

    if (
      (data.MAPS_PROVIDER === 'google' || data.MAPS_PROVIDER === 'mapbox') &&
      !data.MAPS_API_KEY
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['MAPS_API_KEY'],
        message: `MAPS_API_KEY is required when MAPS_PROVIDER is ${data.MAPS_PROVIDER}`,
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
