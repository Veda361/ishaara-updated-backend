import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type {
  ListNotificationsQuery,
  UpdateNotificationPreferencesBody,
} from './notifications.schema.js';
import { notificationsService } from './notifications.service.js';

function requireUserId(req: Request): string {
  if (!req.auth) {
    throw new UnauthorizedError('Authentication required');
  }
  return req.auth.user.id;
}

export const notificationsController = {
  listMine: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const validated = res.locals['validated'] as { query?: ListNotificationsQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const { items, total } = await notificationsService.listMyNotifications(userId, query);
    sendPaginated(
      res,
      items,
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      'Notifications retrieved',
    );
  },

  markRead: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const notificationId = getRequiredParam(req, 'notificationId');
    const updated = await notificationsService.markRead(userId, notificationId);
    sendSuccess(res, updated, 'Notification marked as read');
  },

  getPreferences: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const pref = await notificationsService.getPreferences(userId);
    sendSuccess(res, pref, 'Notification preferences retrieved');
  },

  updatePreferences: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const body = req.body as UpdateNotificationPreferencesBody;
    const pref = await notificationsService.updatePreferences(userId, body);
    sendSuccess(res, pref, 'Notification preferences updated');
  },
};
