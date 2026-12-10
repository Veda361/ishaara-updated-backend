import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { createSmsProvider, type SmsProvider } from '../../providers/sms/sms.provider.js';

export interface SendOtpInput {
  phoneNumber: string;
  code: string;
}

export class OtpService {
  private readonly smsProvider: SmsProvider;

  constructor(smsProvider?: SmsProvider) {
    this.smsProvider = smsProvider ?? createSmsProvider();
  }

  async dispatchLoginOtp({ phoneNumber, code }: SendOtpInput): Promise<void> {
    if (env.NODE_ENV === 'production' && this.smsProvider.name === 'console-dev') {
      throw new Error('Development SMS provider cannot be used in production');
    }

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

