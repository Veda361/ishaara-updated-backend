import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export interface SmsMessage {
  to: string;
  body: string;
  templateId?: string;
}

export interface SmsSendResult {
  delivered: boolean;
  provider: string;
  messageId?: string;
}

export interface SmsProvider {
  readonly name: string;
  sendSms(message: SmsMessage): Promise<SmsSendResult>;
}

export class DisabledSmsProvider implements SmsProvider {
  public readonly name = 'disabled';

  sendSms(_message: SmsMessage): Promise<SmsSendResult> {
    return Promise.reject(
      new Error(
        'SMS delivery is disabled. Configure SMS_PROVIDER and valid credentials before sending OTPs.',
      ),
    );
  }
}

/**
 * Local development/testing-only SMS provider.
 * Strictly blocked from running in production.
 */
export class ConsoleDevSmsProvider implements SmsProvider {
  public readonly name = 'console-dev';

  constructor(private readonly environment: string) {
    if (environment === 'production') {
      throw new Error('ConsoleDevSmsProvider cannot be initialized in production');
    }
  }

  sendSms(message: SmsMessage): Promise<SmsSendResult> {
    if (this.environment === 'production') {
      return Promise.reject(new Error('ConsoleDevSmsProvider is forbidden in production'));
    }

    logger.debug(
      {
        provider: this.name,
        to: message.to,
        body: message.body,
      },
      'Development SMS intercepted (external delivery bypassed in non-production)',
    );

    return Promise.resolve({
      delivered: true,
      provider: this.name,
      messageId: `dev-${Date.now()}`,
    });
  }
}

export function createSmsProvider(): SmsProvider {
  switch (env.SMS_PROVIDER) {
    case 'console-dev':
      return new ConsoleDevSmsProvider(env.NODE_ENV);
    case 'twilio':
    case 'msg91':
      throw new Error(
        `SMS provider "${env.SMS_PROVIDER}" adapter is reserved for Phase 2 credential integration`,
      );
    case 'disabled':
    default:
      return new DisabledSmsProvider();
  }
}
