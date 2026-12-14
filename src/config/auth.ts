import { env } from './env.js';

export const authConfig = {
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  basePath: `${env.API_PREFIX}/auth`,
  trustedOrigins: env.CORS_ALLOWED_ORIGINS,
  cookiePrefix: 'ishaara',
  cookieSameSite: env.AUTH_COOKIE_SAME_SITE,
  cookieDomain: env.AUTH_COOKIE_DOMAIN,
  cookieCacheEnabled: env.AUTH_SESSION_COOKIE_CACHE_ENABLED,
  useSecureCookies:
    env.NODE_ENV === 'production' ||
    (env.APP_URL.startsWith('https://') && env.BETTER_AUTH_URL.startsWith('https://')),
  sessionExpiresInSeconds: 60 * 60 * 24 * 7, // 7 days
  sessionUpdateAgeSeconds: 60 * 60 * 24, // refresh every 24h
  otp: {
    length: 6,
    expiresInSeconds: 300, // 5 minutes
    allowedAttempts: 3,
    resendCooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
  },
  googleOAuth:
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? {
          enabled: true as const,
          clientId: env.GOOGLE_CLIENT_ID,
          clientSecret: env.GOOGLE_CLIENT_SECRET,
        }
      : {
          enabled: false as const,
        },
} as const;
