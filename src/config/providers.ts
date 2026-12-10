import { env } from './env.js';
import {
  DisabledDocumentVerificationProvider,
  type DocumentVerificationProvider,
} from '../providers/document-verification/document-verification.provider.js';
import { DisabledEmailProvider, type EmailProvider } from '../providers/email/email.provider.js';
import { DisabledMapsProvider, type MapsProvider } from '../providers/maps/maps.provider.js';
import {
  DevMockMapsProvider,
  GoogleMapsProvider,
  MapboxMapsProvider,
} from '../providers/maps/routing-providers.js';
import {
  DisabledNotificationProvider,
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
  throw new Error(
    `Email provider "${env.EMAIL_PROVIDER}" transport adapter is not yet configured; configure EMAIL_PROVIDER=disabled until SMTP/Resend/SES transport is added`,
  );
}

export function createMapsProvider(): MapsProvider {
  switch (env.MAPS_PROVIDER) {
    case 'mock-dev':
      return new DevMockMapsProvider(env.NODE_ENV);
    case 'google':
      if (!env.MAPS_API_KEY) {
        throw new Error('MAPS_API_KEY is required for Google Maps provider');
      }
      return new GoogleMapsProvider(env.MAPS_API_KEY, env.MAPS_TIMEOUT_MS);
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
    notifications: new DisabledNotificationProvider(),
  };
}

export const providerStatusSummary = {
  sms: env.SMS_PROVIDER,
  email: env.EMAIL_PROVIDER,
  storage: env.STORAGE_PROVIDER,
  maps: env.MAPS_PROVIDER,
  payments: env.PAYMENT_PROVIDER,
  documentVerification: env.DOCUMENT_VERIFICATION_PROVIDER,
} as const;
