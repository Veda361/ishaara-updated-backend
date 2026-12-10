import { Resend } from 'resend';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailProvider {
  readonly name: string;
  sendEmail(message: EmailMessage): Promise<{ delivered: boolean; messageId?: string }>;
}

export class DisabledEmailProvider implements EmailProvider {
  public readonly name = 'disabled';

  sendEmail(_message: EmailMessage): Promise<{ delivered: boolean; messageId?: string }> {
    return Promise.reject(
      new Error('Email delivery is disabled. Configure EMAIL_PROVIDER and credentials.'),
    );
  }
}

export class ResendEmailProvider implements EmailProvider {
  public readonly name = 'resend';
  private readonly client: Resend;

  constructor(
    apiKey: string,
    private readonly defaultFrom: string,
  ) {
    if (!apiKey || !defaultFrom) {
      throw new Error('ResendEmailProvider requires both EMAIL_API_KEY and EMAIL_FROM');
    }
    this.client = new Resend(apiKey);
  }

  async sendEmail(message: EmailMessage): Promise<{ delivered: boolean; messageId?: string }> {
    const response = await this.client.emails.send({
      from: this.defaultFrom,
      to: [message.to],
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    });

    if (response.error) {
      throw new Error(`Resend API error: ${response.error.message}`);
    }

    if (!response.data.id) {
      throw new Error('Resend API did not confirm delivery message ID');
    }

    return {
      delivered: true,
      messageId: response.data.id,
    };
  }
}
