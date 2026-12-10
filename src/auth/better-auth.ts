import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { phoneNumber } from 'better-auth/plugins';
import { authConfig } from '../config/auth.js';
import { prisma } from '../config/database.js';
import { GLOBAL_ROLES } from '../shared/constants/roles.js';
import { e164PhoneSchema } from '../shared/validators/common.schemas.js';
import { otpService } from './otp/otp.service.js';

export const auth = betterAuth({
  appName: 'ISHAARA',
  secret: authConfig.secret,
  baseURL: authConfig.baseURL,
  basePath: authConfig.basePath,
  trustedOrigins: authConfig.trustedOrigins,
  database: prismaAdapter(prisma, {
    provider: 'postgresql',
  }),
  emailAndPassword: {
    enabled: false,
  },
  session: {
    expiresIn: authConfig.sessionExpiresInSeconds,
    updateAge: authConfig.sessionUpdateAgeSeconds,
    cookieCache: {
      enabled: true,
      maxAge: 300,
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
      isActive: {
        type: 'boolean',
        required: false,
        defaultValue: true,
        input: false,
      },
    },
  },
  advanced: {
    cookiePrefix: authConfig.cookiePrefix,
    useSecureCookies: authConfig.useSecureCookies,
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: 'lax',
      secure: authConfig.useSecureCookies,
      path: '/',
    },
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
  ],
});

export type AuthInstance = typeof auth;

