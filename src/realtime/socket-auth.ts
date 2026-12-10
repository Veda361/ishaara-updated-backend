import type { Socket } from 'socket.io';
import {
  resolveSessionFromHeaders,
  type AuthenticatedUser,
  type SessionResolver,
} from '../auth/session.service.js';
import { logger } from '../config/logger.js';
import { ACCOUNT_STATUSES } from '../shared/constants/roles.js';

export interface AuthenticatedSocketData {
  user: AuthenticatedUser;
  sessionId: string;
}

export type AuthenticatedSocket = Socket<
  Record<string, (...args: never[]) => void>,
  Record<string, (...args: never[]) => void>,
  Record<string, never>,
  AuthenticatedSocketData
>;

export function createSocketAuthMiddleware(resolver: SessionResolver = resolveSessionFromHeaders) {
  return async (socket: AuthenticatedSocket, next: (err?: Error) => void): Promise<void> => {
    try {
      const authContext = await resolver(socket.handshake.headers);
      if (!authContext) {
        next(new Error('UNAUTHORIZED: Valid session required for Socket.IO connection'));
        return;
      }

      if (
        !authContext.user.isActive ||
        authContext.user.accountStatus !== ACCOUNT_STATUSES.ACTIVE
      ) {
        next(new Error('FORBIDDEN: Account is inactive or suspended'));
        return;
      }

      socket.data.user = authContext.user;
      socket.data.sessionId = authContext.session.id;
      next();
    } catch (error) {
      logger.warn({ err: error, socketId: socket.id }, 'Socket.IO authentication failed');
      next(new Error('UNAUTHORIZED: Failed to verify session'));
    }
  };
}
