import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { createEmailProvider } from '../../config/providers.js';
import { Prisma } from '../../generated/prisma/client.js';
import { NotificationChannel, NotificationDeliveryStatus } from '../../generated/prisma/enums.js';
import type { UserNotificationDispatchPayload } from '../../jobs/producers/phase5-jobs.js';
import { createSmsProvider } from '../../providers/sms/sms.provider.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import type {
  ListNotificationsQuery,
  UpdateNotificationPreferencesBody,
} from './notifications.schema.js';

export class NotificationsService {
  async getPreferences(userId: string) {
    const pref = await prisma.notificationPreference.findUnique({
      where: { userId },
    });

    if (pref) {
      return pref;
    }

    return prisma.notificationPreference.create({
      data: { userId },
    });
  }

  async updatePreferences(userId: string, input: UpdateNotificationPreferencesBody) {
    return prisma.notificationPreference.upsert({
      where: { userId },
      create: {
        userId,
        ...(input.journeyUpdates !== undefined ? { journeyUpdates: input.journeyUpdates } : {}),
        ...(input.messagesEnabled !== undefined ? { messagesEnabled: input.messagesEnabled } : {}),
        ...(input.supportUpdates !== undefined ? { supportUpdates: input.supportUpdates } : {}),
        ...(input.ratingReminders !== undefined ? { ratingReminders: input.ratingReminders } : {}),
        ...(input.marketingEnabled !== undefined
          ? { marketingEnabled: input.marketingEnabled }
          : {}),
        ...(input.emailEnabled !== undefined ? { emailEnabled: input.emailEnabled } : {}),
        ...(input.smsEnabled !== undefined ? { smsEnabled: input.smsEnabled } : {}),
        ...(input.pushEnabled !== undefined ? { pushEnabled: input.pushEnabled } : {}),
        ...(input.emergencyContacts !== undefined
          ? { emergencyContacts: input.emergencyContacts }
          : {}),
      },
      update: {
        ...(input.journeyUpdates !== undefined ? { journeyUpdates: input.journeyUpdates } : {}),
        ...(input.messagesEnabled !== undefined ? { messagesEnabled: input.messagesEnabled } : {}),
        ...(input.supportUpdates !== undefined ? { supportUpdates: input.supportUpdates } : {}),
        ...(input.ratingReminders !== undefined ? { ratingReminders: input.ratingReminders } : {}),
        ...(input.marketingEnabled !== undefined
          ? { marketingEnabled: input.marketingEnabled }
          : {}),
        ...(input.emailEnabled !== undefined ? { emailEnabled: input.emailEnabled } : {}),
        ...(input.smsEnabled !== undefined ? { smsEnabled: input.smsEnabled } : {}),
        ...(input.pushEnabled !== undefined ? { pushEnabled: input.pushEnabled } : {}),
        ...(input.emergencyContacts !== undefined
          ? { emergencyContacts: input.emergencyContacts }
          : {}),
      },
    });
  }

  async listMyNotifications(userId: string, query: ListNotificationsQuery) {
    const where = { userId };
    const [items, total] = await Promise.all([
      prisma.notificationRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.notificationRecord.count({ where }),
    ]);
    return { items, total };
  }

  async markRead(userId: string, notificationId: string) {
    const record = await prisma.notificationRecord.findFirst({
      where: { id: notificationId, userId },
    });
    if (!record) {
      throw new NotFoundError('Notification not found', 'NOTIFICATION_NOT_FOUND');
    }

    return prisma.notificationRecord.update({
      where: { id: notificationId },
      data: { readAt: record.readAt ?? new Date() },
    });
  }

  async dispatchUserNotification(payload: UserNotificationDispatchPayload): Promise<void> {
    const existing = await prisma.notificationRecord.findUnique({
      where: { idempotencyKey: payload.idempotencyKey },
      select: { id: true },
    });
    if (existing) {
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, email: true, phoneNumber: true },
    });
    if (!user) {
      return;
    }

    const prefs = await this.getPreferences(user.id);
    const isSafetyCritical = payload.eventType.startsWith('SOS_');

    const categoryAllowed =
      isSafetyCritical ||
      (payload.eventType === 'NEW_MESSAGE' && prefs.messagesEnabled) ||
      (payload.eventType === 'SUPPORT_TICKET_UPDATED' && prefs.supportUpdates) ||
      (payload.eventType === 'RATING_REMINDER' && prefs.ratingReminders) ||
      (['JOURNEY_STARTED', 'TRACKING_AVAILABLE', 'JOURNEY_ARRIVED', 'JOURNEY_COMPLETED'].includes(
        payload.eventType,
      ) &&
        prefs.journeyUpdates);

    const status = categoryAllowed
      ? NotificationDeliveryStatus.DISPATCHED
      : NotificationDeliveryStatus.SKIPPED_PREFERENCE;

    await prisma.notificationRecord
      .create({
        data: {
          userId: user.id,
          eventType: payload.eventType,
          channel: NotificationChannel.IN_APP,
          title: payload.title,
          body: payload.body,
          ...(payload.metadata ? { metadata: payload.metadata } : {}),
          deliveryStatus: status,
          providerName: 'in-app-inbox',
          idempotencyKey: payload.idempotencyKey,
          dispatchedAt: status === NotificationDeliveryStatus.DISPATCHED ? new Date() : null,
        },
      })
      .catch((err: unknown) => {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          return;
        }
        throw err;
      });

    if (!categoryAllowed) {
      return;
    }

    if (payload.sendEmailIfEnabled && (isSafetyCritical || prefs.emailEnabled)) {
      const emailKey = `${payload.idempotencyKey}:email`;
      let emailStatus: NotificationDeliveryStatus = NotificationDeliveryStatus.SKIPPED_DISABLED;
      let emailProviderName: string = env.EMAIL_PROVIDER;
      let failureReason: string | undefined;

      if (env.EMAIL_PROVIDER !== 'disabled') {
        try {
          const emailProvider = createEmailProvider();
          emailProviderName = emailProvider.name;
          await emailProvider.sendEmail({
            to: user.email,
            subject: payload.title,
            text: payload.body,
          });
          emailStatus = NotificationDeliveryStatus.DISPATCHED;
        } catch (err) {
          emailStatus = NotificationDeliveryStatus.FAILED;
          failureReason = err instanceof Error ? err.message : 'Email provider failed';
          logger.warn({ err, userId: user.id, eventType: payload.eventType }, 'Email alert failed');
        }
      }

      await prisma.notificationRecord
        .create({
          data: {
            userId: user.id,
            eventType: payload.eventType,
            channel: NotificationChannel.EMAIL,
            title: payload.title,
            body: payload.body,
            ...(payload.metadata ? { metadata: payload.metadata } : {}),
            deliveryStatus: emailStatus,
            providerName: emailProviderName,
            ...(failureReason ? { failureReason } : {}),
            idempotencyKey: emailKey,
            dispatchedAt: emailStatus === NotificationDeliveryStatus.DISPATCHED ? new Date() : null,
          },
        })
        .catch(() => undefined);
    }

    if (payload.sendSmsIfEnabled && user.phoneNumber && (isSafetyCritical || prefs.smsEnabled)) {
      const smsKey = `${payload.idempotencyKey}:sms`;
      let smsStatus: NotificationDeliveryStatus = NotificationDeliveryStatus.SKIPPED_DISABLED;
      let smsProviderName: string = env.SMS_PROVIDER;
      let failureReason: string | undefined;

      if (env.SMS_PROVIDER !== 'disabled') {
        try {
          const smsProvider = createSmsProvider();
          smsProviderName = smsProvider.name;
          await smsProvider.sendSms({
            to: user.phoneNumber,
            body: `${payload.title}: ${payload.body}`,
          });
          smsStatus = NotificationDeliveryStatus.DISPATCHED;
        } catch (err) {
          smsStatus = NotificationDeliveryStatus.FAILED;
          failureReason = err instanceof Error ? err.message : 'SMS provider failed';
          logger.warn({ err, userId: user.id, eventType: payload.eventType }, 'SMS alert failed');
        }
      }

      await prisma.notificationRecord
        .create({
          data: {
            userId: user.id,
            eventType: payload.eventType,
            channel: NotificationChannel.SMS,
            title: payload.title,
            body: payload.body,
            ...(payload.metadata ? { metadata: payload.metadata } : {}),
            deliveryStatus: smsStatus,
            providerName: smsProviderName,
            ...(failureReason ? { failureReason } : {}),
            idempotencyKey: smsKey,
            dispatchedAt: smsStatus === NotificationDeliveryStatus.DISPATCHED ? new Date() : null,
          },
        })
        .catch(() => undefined);
    }
  }
}

export const notificationsService = new NotificationsService();
