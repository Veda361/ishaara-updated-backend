import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { phoneNumber } from 'better-auth/plugins';
import { authConfig } from '../config/auth.js';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { createEmailProvider } from '../config/providers.js';
import { ACCOUNT_STATUSES, GLOBAL_ROLES } from '../shared/constants/roles.js';
import { e164PhoneSchema } from '../shared/validators/common.schemas.js';
import { otpService } from './otp/otp.service.js';
import {
  platformAdminPasswordService,
  type PlatformAdminPasswordService,
} from './platform-admin-password.service.js';
import { platformAdminPasswordAuth } from './plugins/platform-admin-password.plugin.js';

export interface CreateAuthOptions {
  useSecureCookies?: boolean;
  trustedOrigins?: string[];
  platformAdminService?: PlatformAdminPasswordService;
}

export function createAuthInstance(options: CreateAuthOptions = {}) {
  const useSecureCookies = options.useSecureCookies ?? authConfig.useSecureCookies;
  const trustedOrigins = options.trustedOrigins ?? authConfig.trustedOrigins;

  return betterAuth({
    appName: 'ISHAARA',
    secret: authConfig.secret,
    baseURL: authConfig.baseURL,
    basePath: authConfig.basePath,
    trustedOrigins,
    database: prismaAdapter(prisma, {
      provider: 'postgresql',
    }),
    emailAndPassword: {
      enabled: false,
    },
    emailVerification: {
      sendOnSignUp: false,
      sendVerificationEmail: async ({ user, url }) => {
        if (env.EMAIL_PROVIDER === 'disabled') {
          logger.warn(
            { userId: user.id },
            'Verification email skipped because EMAIL_PROVIDER is disabled',
          );
          return;
        }
        const emailProvider = createEmailProvider();
        await emailProvider.sendEmail({
          to: user.email,
          subject: 'Verify your ISHAARA email address',
          text: `Verify your email address by opening this link: ${url}`,
        });
      },
    },
    ...(authConfig.googleOAuth.enabled
      ? {
          socialProviders: {
            google: {
              clientId: authConfig.googleOAuth.clientId,
              clientSecret: authConfig.googleOAuth.clientSecret,
              prompt: 'select_account',
            },
          },
        }
      : {}),
    session: {
      expiresIn: authConfig.sessionExpiresInSeconds,
      updateAge: authConfig.sessionUpdateAgeSeconds,
      cookieCache: {
        enabled: authConfig.cookieCacheEnabled,
        ...(authConfig.cookieCacheEnabled ? { maxAge: 300 } : {}),
      },
    },
    user: {
      additionalFields: {
        globalRole: {
          type: 'string',
          required: false,
          defaultValue: GLOBAL_ROLES.PASSENGER,
          // Never allow client-supplied global role elevation on signup.
          input: false,
        },
        accountStatus: {
          type: 'string',
          required: false,
          defaultValue: ACCOUNT_STATUSES.ACTIVE,
          input: false,
        },
        isActive: {
          type: 'boolean',
          required: false,
          defaultValue: true,
          input: false,
        },
        isPlatformReviewer: {
          type: 'boolean',
          required: false,
          defaultValue: false,
          input: false,
        },
      },
    },
    advanced: {
      cookiePrefix: authConfig.cookiePrefix,
      useSecureCookies,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: authConfig.cookieSameSite,
        secure: useSecureCookies,
        path: '/',
        ...(authConfig.cookieDomain ? { domain: authConfig.cookieDomain } : {}),
      },
      ...(authConfig.cookieDomain
        ? {
            crossSubDomainCookies: {
              enabled: true,
              domain: authConfig.cookieDomain,
            },
          }
        : {}),
      database: {
        generateId: 'uuid',
      },
    },
    plugins: [
      phoneNumber({
        otpLength: authConfig.otp.length,
        expiresIn: authConfig.otp.expiresInSeconds,
        allowedAttempts: authConfig.otp.allowedAttempts,
        phoneNumberValidator: (value: string) => e164PhoneSchema.safeParse(value).success,
        sendOTP: async ({ phoneNumber: phone, code }) => {
          await otpService.dispatchLoginOtp({ phoneNumber: phone, code });
        },
        signUpOnVerification: {
          getTempEmail: (phone: string) => {
            const digits = phone.replace(/[^\d]/g, '');
            return `phone_${digits}@users.ishaara.local`;
          },
          getTempName: (phone: string) => `User ${phone.slice(-4)}`,
        },
      }),
      platformAdminPasswordAuth(options.platformAdminService ?? platformAdminPasswordService),
    ],
  });
}

export const auth = createAuthInstance();

export type AuthInstance = typeof auth;
