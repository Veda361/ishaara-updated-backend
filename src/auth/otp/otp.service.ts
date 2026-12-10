import { createHash } from 'node:crypto';
import { authConfig } from '../../config/auth.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { redisClient } from '../../config/redis.js';
import { createSmsProvider, type SmsProvider } from '../../providers/sms/sms.provider.js';
import { RateLimitError } from '../../shared/errors/app-error.js';

export interface SendOtpInput {
  phoneNumber: string;
  code: string;
}

export interface OtpCooldownStore {
  acquireCooldown(key: string, ttlSeconds: number): Promise<boolean>;
}

const redisCooldownStore: OtpCooldownStore = {
  async acquireCooldown(key: string, ttlSeconds: number): Promise<boolean> {
    if (redisClient.status !== 'ready') {
      if (env.NODE_ENV === 'production') {
        throw new Error('Redis must be connected in production for OTP cooldown enforcement');
      }
      return true;
    }
    const result = await redisClient.set(key, '1', 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  },
};

export function hashIdentifier(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export class OtpService {
  private readonly smsProvider: SmsProvider;
  private readonly cooldownStore: OtpCooldownStore;
  private readonly cooldownSeconds: number;

  constructor(options?: {
    smsProvider?: SmsProvider;
    cooldownStore?: OtpCooldownStore;
    cooldownSeconds?: number;
  }) {
    this.smsProvider = options?.smsProvider ?? createSmsProvider();
    this.cooldownStore = options?.cooldownStore ?? redisCooldownStore;
    this.cooldownSeconds = options?.cooldownSeconds ?? authConfig.otp.resendCooldownSeconds;
  }

  async assertResendCooldown(phoneNumber: string): Promise<void> {
    const key = `ishaara:otp:cooldown:${hashIdentifier(phoneNumber)}`;
    const acquired = await this.cooldownStore.acquireCooldown(key, this.cooldownSeconds);
    if (!acquired) {
      throw new RateLimitError(
        `Please wait ${this.cooldownSeconds} seconds before requesting another OTP`,
        'OTP_RESEND_COOLDOWN',
      );
    }
  }

  async dispatchLoginOtp({ phoneNumber, code }: SendOtpInput): Promise<void> {
    if (env.NODE_ENV === 'production' && this.smsProvider.name === 'console-dev') {
      throw new Error('Development SMS provider cannot be used in production');
    }

    await this.assertResendCooldown(phoneNumber);

    const messageBody = `Your ISHAARA verification code is ${code}. It expires in 5 minutes. Do not share this code with anyone.`;

    try {
      await this.smsProvider.sendSms({
        to: phoneNumber,
        body: messageBody,
      });

      logger.info(
        {
          provider: this.smsProvider.name,
          phoneMasked: maskPhoneNumber(phoneNumber),
        },
        'OTP dispatch requested',
      );
    } catch (error) {
      logger.error(
        {
          err: error,
          provider: this.smsProvider.name,
          phoneMasked: maskPhoneNumber(phoneNumber),
        },
        'Failed to dispatch OTP via SMS provider',
      );
      throw error;
    }
  }
}

export function maskPhoneNumber(phone: string): string {
  if (phone.length <= 4) {
    return '****';
  }
  return `${phone.slice(0, 3)}****${phone.slice(-3)}`;
}

export const otpService = new OtpService();
