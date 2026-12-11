import { z } from 'zod';
import { DevicePlatform } from '../../generated/prisma/enums.js';
import {
  e164PhoneSchema,
  paginationQuerySchema,
  uuidSchema,
} from '../../shared/validators/common.schemas.js';

export const notificationIdParamSchema = z.object({
  notificationId: uuidSchema,
});

export const deviceTokenIdParamSchema = z.object({
  tokenId: uuidSchema,
});

export const listNotificationsQuerySchema = paginationQuerySchema;

export const deliveryAnalyticsQuerySchema = z.object({
  hours: z.coerce.number().int().min(1).max(720).default(24),
});

export const registerDeviceTokenSchema = z.object({
  platform: z.enum(DevicePlatform),
  deviceToken: z.string().trim().min(16).max(512),
  providerName: z.enum(['fcm', 'apns']).optional(),
  deviceLabel: z.string().trim().min(2).max(80).optional(),
});

export const emergencyContactSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phoneNumber: e164PhoneSchema,
  relationship: z.string().trim().min(2).max(60).optional(),
});

export const updateNotificationPreferencesSchema = z.object({
  journeyUpdates: z.boolean().optional(),
  messagesEnabled: z.boolean().optional(),
  supportUpdates: z.boolean().optional(),
  ratingReminders: z.boolean().optional(),
  marketingEnabled: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
  smsEnabled: z.boolean().optional(),
  pushEnabled: z.boolean().optional(),
  emergencyContacts: z.array(emergencyContactSchema).max(5).optional(),
});

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;
export type RegisterDeviceTokenBody = z.infer<typeof registerDeviceTokenSchema>;
export type DeliveryAnalyticsQuery = z.infer<typeof deliveryAnalyticsQuerySchema>;
export type UpdateNotificationPreferencesBody = z.infer<typeof updateNotificationPreferencesSchema>;
