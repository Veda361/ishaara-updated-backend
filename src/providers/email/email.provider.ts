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

