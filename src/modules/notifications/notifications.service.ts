import { createHash } from 'node:crypto';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import {
  createEmailProvider,
  createNotificationProvider,
  resolveFcmConfig,
} from '../../config/providers.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  DevicePlatform,
  NotificationChannel,
  NotificationDeliveryStatus,
} from '../../generated/prisma/enums.js';
import type { UserNotificationDispatchPayload } from '../../jobs/producers/phase5-jobs.js';
import { createSmsProvider } from '../../providers/sms/sms.provider.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import type {
  ListNotificationsQuery,
  RegisterDeviceTokenBody,
  UpdateNotificationPreferencesBody,
} from './notifications.schema.js';

function hashDeviceToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function maskDeviceToken(rawToken: string): string {
  return `***${rawToken.slice(-4)}`;
}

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

    if (isSafetyCritical || prefs.pushEnabled) {
      const tokens = await prisma.pushDeviceToken.findMany({
        where: { userId: user.id, isActive: true },
        take: 10,
      });

      if (tokens.length > 0) {
        const pushProvider = createNotificationProvider();
        for (const token of tokens) {
          const pushKey = `${payload.idempotencyKey}:push:${token.id}`;
          let pushStatus: NotificationDeliveryStatus = NotificationDeliveryStatus.SKIPPED_DISABLED;
          let pushProviderName = pushProvider.name;
          let failureReason: string | undefined;

          if (env.PUSH_PROVIDER !== 'disabled') {
            try {
              const res = await pushProvider.sendPush({
                userId: user.id,
                deviceToken: token.deviceToken,
                platform: token.platform,
                providerName: token.providerName,
                title: payload.title,
                body: payload.body,
              });
              pushProviderName = res.provider;
              pushStatus = NotificationDeliveryStatus.DISPATCHED;
              await prisma.pushDeviceToken.update({
                where: { id: token.id },
                data: { lastUsedAt: new Date() },
              });
            } catch (err) {
              pushStatus = NotificationDeliveryStatus.FAILED;
              failureReason = err instanceof Error ? err.message : 'Push delivery failed';
              logger.warn(
                { err, userId: user.id, tokenId: token.id, platform: token.platform },
                'Push notification delivery failed',
              );
            }
          }

          await prisma.notificationRecord
            .create({
              data: {
                userId: user.id,
                eventType: payload.eventType,
                channel: NotificationChannel.PUSH,
                title: payload.title,
                body: payload.body,
                ...(payload.metadata ? { metadata: payload.metadata } : {}),
                deliveryStatus: pushStatus,
                providerName: pushProviderName,
                ...(failureReason ? { failureReason } : {}),
                idempotencyKey: pushKey,
                dispatchedAt:
                  pushStatus === NotificationDeliveryStatus.DISPATCHED ? new Date() : null,
              },
            })
            .catch(() => undefined);
        }
      }
    }
  }

  async registerDeviceToken(params: {
    userId: string;
    input: RegisterDeviceTokenBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const tokenHash = hashDeviceToken(params.input.deviceToken);
    const providerName =
      params.input.providerName ??
      (params.input.platform === DevicePlatform.IOS && env.PUSH_PROVIDER !== 'fcm'
        ? 'apns'
        : 'fcm');

    const record = await prisma.$transaction(async (tx) => {
      const saved = await tx.pushDeviceToken.upsert({
        where: { tokenHash },
        create: {
          userId: params.userId,
          platform: params.input.platform,
          providerName,
          tokenHash,
          deviceToken: params.input.deviceToken,
          deviceLabel: params.input.deviceLabel ?? null,
          isActive: true,
        },
        update: {
          userId: params.userId,
          platform: params.input.platform,
          providerName,
          deviceToken: params.input.deviceToken,
          deviceLabel: params.input.deviceLabel ?? null,
          isActive: true,
          revokedAt: null,
        },
        select: {
          id: true,
          platform: true,
          providerName: true,
          deviceLabel: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await recordAuditLog(
        {
          actorId: params.userId,
          action: 'notification.device_token.registered',
          entityType: 'PushDeviceToken',
          entityId: saved.id,
          metadata: { platform: saved.platform, providerName: saved.providerName },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return saved;
    });

    return {
      ...record,
      tokenPreview: maskDeviceToken(params.input.deviceToken),
    };
  }

  async listMyDeviceTokens(userId: string) {
    const tokens = await prisma.pushDeviceToken.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        platform: true,
        providerName: true,
        deviceLabel: true,
        isActive: true,
        revokedAt: true,
        lastUsedAt: true,
        createdAt: true,
      },
    });
    return tokens;
  }

  async revokeDeviceToken(params: {
    userId: string;
    tokenId: string;
    requestId?: string;
    ipAddress?: string;
  }) {
    const token = await prisma.pushDeviceToken.findFirst({
      where: { id: params.tokenId, userId: params.userId },
      select: { id: true, isActive: true, revokedAt: true },
    });

    if (!token) {
      throw new NotFoundError('Device token not found', 'DEVICE_TOKEN_NOT_FOUND');
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.pushDeviceToken.update({
        where: { id: token.id },
        data: { isActive: false, revokedAt: token.revokedAt ?? new Date() },
        select: { id: true, isActive: true, revokedAt: true },
      });

      await recordAuditLog(
        {
          actorId: params.userId,
          action: 'notification.device_token.revoked',
          entityType: 'PushDeviceToken',
          entityId: token.id,
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  }

  async getDeliveryAnalytics(hours: number) {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);
    const [grouped, activeTokens] = await Promise.all([
      prisma.notificationRecord.groupBy({
        by: ['channel', 'deliveryStatus', 'providerName'],
        where: { createdAt: { gte: since } },
        _count: { id: true },
      }),
      prisma.pushDeviceToken.groupBy({
        by: ['platform'],
        where: { isActive: true },
        _count: { id: true },
      }),
    ]);

    return {
      windowHours: hours,
      since: since.toISOString(),
      deliveries: grouped.map((g) => ({
        channel: g.channel,
        deliveryStatus: g.deliveryStatus,
        providerName: g.providerName,
        count: g._count.id,
      })),
      activePushDevicesByPlatform: Object.fromEntries(
        activeTokens.map((t) => [t.platform, t._count.id]),
      ),
    };
  }

  getPublicWebPushConfig() {
    let projectId = env.FCM_PROJECT_ID ?? null;
    if (!projectId && env.FCM_SERVICE_ACCOUNT_PATH) {
      try {
        projectId = resolveFcmConfig()?.projectId ?? null;
      } catch {
        projectId = null;
      }
    }

    const configured = Boolean(
      env.PUSH_PROVIDER !== 'disabled' &&
      projectId &&
      env.FIREBASE_WEB_API_KEY &&
      env.FIREBASE_WEB_APP_ID &&
      env.FIREBASE_WEB_VAPID_KEY,
    );

    return {
      configured,
      pushProvider: env.PUSH_PROVIDER,
      firebaseConfig: {
        apiKey: env.FIREBASE_WEB_API_KEY ?? null,
        authDomain: env.FIREBASE_WEB_AUTH_DOMAIN ?? null,
        projectId,
        storageBucket: env.FIREBASE_WEB_STORAGE_BUCKET ?? null,
        messagingSenderId: env.FIREBASE_WEB_MESSAGING_SENDER_ID ?? null,
        appId: env.FIREBASE_WEB_APP_ID ?? null,
        measurementId: env.FIREBASE_WEB_MEASUREMENT_ID ?? null,
      },
      vapidKey: env.FIREBASE_WEB_VAPID_KEY ?? null,
    };
  }
}

export const notificationsService = new NotificationsService();
