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
        bodyLength: message.body.length,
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

export class TwilioSmsProvider implements SmsProvider {
  public readonly name = 'twilio';

  constructor(
    private readonly accountSid: string,
    private readonly authToken: string,
    private readonly fromNumberOrSenderId: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!accountSid || !authToken || !fromNumberOrSenderId) {
      throw new Error(
        'TwilioSmsProvider requires SMS_TWILIO_ACCOUNT_SID, auth token, and sender ID/number',
      );
    }
  }

  async sendSms(message: SmsMessage): Promise<SmsSendResult> {
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.accountSid)}/Messages.json`;
    const authHeader = Buffer.from(`${this.accountSid}:${this.authToken}`).toString('base64');
    const params = new URLSearchParams({
      To: message.to,
      From: this.fromNumberOrSenderId,
      Body: message.body,
    });

    const response = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      signal: AbortSignal.timeout(8_000),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      sid?: string;
      message?: string;
    };

    if (!response.ok || !payload.sid) {
      throw new Error(
        `Twilio SMS request failed (${response.status}): ${payload.message ?? 'Unknown error'}`,
      );
    }

    return {
      delivered: true,
      provider: this.name,
      messageId: payload.sid,
    };
  }
}

export function createSmsProvider(): SmsProvider {
  switch (env.SMS_PROVIDER) {
    case 'console-dev':
      return new ConsoleDevSmsProvider(env.NODE_ENV);
    case 'twilio': {
      const sid = env.SMS_TWILIO_ACCOUNT_SID;
      const token = env.SMS_TWILIO_AUTH_TOKEN ?? env.SMS_API_KEY;
      const from = env.SMS_TWILIO_FROM ?? env.SMS_SENDER_ID;
      if (!sid || !token) {
        throw new Error('SMS_TWILIO_ACCOUNT_SID and auth token are required for Twilio');
      }
      return new TwilioSmsProvider(sid, token, from);
    }
    case 'msg91':
      throw new Error('MSG91 SMS adapter is reserved; configure twilio, console-dev, or disabled');
    case 'disabled':
    default:
      return new DisabledSmsProvider();
  }
}
