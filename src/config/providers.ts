import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { env } from './env.js';
import {
  DisabledDocumentVerificationProvider,
  type DocumentVerificationProvider,
} from '../providers/document-verification/document-verification.provider.js';
import {
  DisabledEmailProvider,
  ResendEmailProvider,
  type EmailProvider,
} from '../providers/email/email.provider.js';
import { DisabledMapsProvider, type MapsProvider } from '../providers/maps/maps.provider.js';
import {
  DevMockMapsProvider,
  GoogleMapsProvider,
  MapboxMapsProvider,
} from '../providers/maps/routing-providers.js';
import {
  ApnsPushProvider,
  CompositePushNotificationProvider,
  DisabledNotificationProvider,
  FcmPushProvider,
  type FcmConfig,
  type NotificationProvider,
} from '../providers/notifications/notification.provider.js';
import {
  DisabledPaymentProvider,
  type PaymentProvider,
} from '../providers/payments/payment.provider.js';
import {
  MockPaymentProvider,
  RazorpayPaymentProvider,
} from '../providers/payments/payment-providers.js';
import { createSmsProvider, type SmsProvider } from '../providers/sms/sms.provider.js';
import { createStorageProvider } from './storage.js';
import type { StorageProvider } from '../providers/storage/storage.provider.js';

export interface ProviderRegistry {
  sms: SmsProvider;
  email: EmailProvider;
  payments: PaymentProvider;
  maps: MapsProvider;
  documentVerification: DocumentVerificationProvider;
  storage: StorageProvider;
  notifications: NotificationProvider;
}

export function createEmailProvider(): EmailProvider {
  if (env.EMAIL_PROVIDER === 'disabled') {
    return new DisabledEmailProvider();
  }
  if (env.EMAIL_PROVIDER === 'resend') {
    if (!env.EMAIL_API_KEY || !env.EMAIL_FROM) {
      throw new Error('EMAIL_API_KEY and EMAIL_FROM are required when EMAIL_PROVIDER=resend');
    }
    return new ResendEmailProvider(env.EMAIL_API_KEY, env.EMAIL_FROM);
  }
  throw new Error(
    `Email provider "${env.EMAIL_PROVIDER}" transport adapter is not yet configured; configure EMAIL_PROVIDER=resend or disabled`,
  );
}

const serviceAccountJsonSchema = z.object({
  type: z.literal('service_account').optional(),
  project_id: z.string().min(1),
  client_email: z.string().min(1),
  private_key: z.string().min(1),
});

export function resolveFcmConfig(overrides?: {
  serviceAccountPath?: string;
  projectId?: string;
  clientEmail?: string;
  privateKey?: string;
}): FcmConfig | undefined {
  const projectId = overrides?.projectId ?? env.FCM_PROJECT_ID;
  const clientEmail = overrides?.clientEmail ?? env.FCM_CLIENT_EMAIL;
  const privateKey = overrides?.privateKey ?? env.FCM_PRIVATE_KEY;

  if (projectId && clientEmail && privateKey) {
    return { projectId, clientEmail, privateKey };
  }

  const filePath = overrides?.serviceAccountPath ?? env.FCM_SERVICE_ACCOUNT_PATH;
  if (!filePath) {
    return undefined;
  }

  const resolvedPath = resolve(process.cwd(), filePath);
  const rawJson = JSON.parse(readFileSync(resolvedPath, 'utf8')) as unknown;
  const parsed = serviceAccountJsonSchema.parse(rawJson);

  return {
    projectId: parsed.project_id,
    clientEmail: parsed.client_email,
    privateKey: parsed.private_key,
  };
}

export function createNotificationProvider(): NotificationProvider {
  const fcmConfig =
    env.PUSH_PROVIDER === 'fcm' || env.PUSH_PROVIDER === 'hybrid' ? resolveFcmConfig() : undefined;
  const fcm = fcmConfig ? new FcmPushProvider(fcmConfig) : undefined;

  const apns =
    (env.PUSH_PROVIDER === 'apns' || env.PUSH_PROVIDER === 'hybrid') &&
    env.APNS_KEY_ID &&
    env.APNS_TEAM_ID &&
    env.APNS_BUNDLE_ID &&
    env.APNS_PRIVATE_KEY
      ? new ApnsPushProvider({
          keyId: env.APNS_KEY_ID,
          teamId: env.APNS_TEAM_ID,
          bundleId: env.APNS_BUNDLE_ID,
          privateKey: env.APNS_PRIVATE_KEY,
          useSandbox: env.APNS_USE_SANDBOX,
        })
      : undefined;

  if (env.PUSH_PROVIDER === 'fcm' && fcm) {
    return fcm;
  }
  if (env.PUSH_PROVIDER === 'apns' && apns) {
    return apns;
  }
  if (env.PUSH_PROVIDER === 'hybrid' && (fcm || apns)) {
    return new CompositePushNotificationProvider({
      ...(fcm ? { fcm } : {}),
      ...(apns ? { apns } : {}),
    });
  }
  return new DisabledNotificationProvider();
}

export function getGoogleMapsServerApiKey(): string | undefined {
  return env.GOOGLE_MAPS_SERVER_API_KEY ?? env.MAPS_API_KEY;
}

export function createMapsProvider(): MapsProvider {
  switch (env.MAPS_PROVIDER) {
    case 'mock-dev':
      return new DevMockMapsProvider(env.NODE_ENV);
    case 'google': {
      const serverApiKey = getGoogleMapsServerApiKey();
      if (!serverApiKey) {
        throw new Error(
          'GOOGLE_MAPS_SERVER_API_KEY (or MAPS_API_KEY) is required for Google Maps provider',
        );
      }
      return new GoogleMapsProvider(serverApiKey, env.MAPS_TIMEOUT_MS);
    }
    case 'mapbox':
      if (!env.MAPS_API_KEY) {
        throw new Error('MAPS_API_KEY is required for Mapbox provider');
      }
      return new MapboxMapsProvider(env.MAPS_API_KEY, env.MAPS_TIMEOUT_MS);
    case 'disabled':
    default:
      return new DisabledMapsProvider();
  }
}

export function createPaymentProvider(): PaymentProvider {
  switch (env.PAYMENT_PROVIDER) {
    case 'mock-dev':
      return new MockPaymentProvider(
        env.NODE_ENV,
        env.PAYMENT_WEBHOOK_SECRET ?? env.BETTER_AUTH_SECRET,
      );
    case 'razorpay':
      if (!env.PAYMENT_PUBLIC_KEY || !env.PAYMENT_SECRET_KEY || !env.PAYMENT_WEBHOOK_SECRET) {
        throw new Error(
          'PAYMENT_PUBLIC_KEY, PAYMENT_SECRET_KEY, and PAYMENT_WEBHOOK_SECRET are required for Razorpay',
        );
      }
      return new RazorpayPaymentProvider(
        env.PAYMENT_PUBLIC_KEY,
        env.PAYMENT_SECRET_KEY,
        env.PAYMENT_WEBHOOK_SECRET,
      );
    case 'stripe':
      throw new Error(
        'Stripe adapter is reserved; configure razorpay or mock-dev in non-production',
      );
    case 'disabled':
    default:
      return new DisabledPaymentProvider();
  }
}

export function createProviderRegistry(): ProviderRegistry {
  return {
    sms: createSmsProvider(),
    email: createEmailProvider(),
    payments: createPaymentProvider(),
    maps: createMapsProvider(),
    documentVerification: new DisabledDocumentVerificationProvider(),
    storage: createStorageProvider(),
    notifications: createNotificationProvider(),
  };
}

export const providerStatusSummary = {
  sms: env.SMS_PROVIDER,
  email: env.EMAIL_PROVIDER,
  push: env.PUSH_PROVIDER,
  storage: env.STORAGE_PROVIDER,
  maps: env.MAPS_PROVIDER,
  payments: env.PAYMENT_PROVIDER,
  documentVerification: env.DOCUMENT_VERIFICATION_PROVIDER,
} as const;
