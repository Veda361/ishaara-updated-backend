import { env } from './env.js';

export const authConfig = {
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  basePath: `${env.API_PREFIX}/auth`,
  trustedOrigins: env.CORS_ALLOWED_ORIGINS,
  cookiePrefix: 'ishaara',
  useSecureCookies: env.NODE_ENV === 'production',
  sessionExpiresInSeconds: 60 * 60 * 24 * 7, // 7 days
  sessionUpdateAgeSeconds: 60 * 60 * 24, // refresh every 24h
  otp: {
    length: 6,
    expiresInSeconds: 300, // 5 minutes
    allowedAttempts: 3,
  },
} as const;

