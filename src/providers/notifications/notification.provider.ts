export interface PushNotificationPayload {
  userId: string;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface NotificationProvider {
  readonly name: string;
  sendPush(payload: PushNotificationPayload): Promise<{ dispatched: boolean }>;
}

export class DisabledNotificationProvider implements NotificationProvider {
  public readonly name = 'disabled';

  sendPush(_payload: PushNotificationPayload): Promise<{ dispatched: boolean }> {
    return Promise.reject(
      new Error('Push notification provider is not configured in this foundation phase.'),
    );
  }
}

