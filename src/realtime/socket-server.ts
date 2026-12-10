import type { Server as HttpServer } from 'node:http';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Redis } from 'ioredis';
import { Server as SocketIOServer } from 'socket.io';
import { logger } from '../config/logger.js';
import { createRedisClient } from '../config/redis.js';
import { socketConfig } from '../config/socket.js';
import { metricsRegistry } from '../modules/operational-monitoring/metrics.registry.js';
import { attachBookingSocketIoEmitter } from './publishers/booking-events.publisher.js';
import { attachSocketIoEmitter } from './publishers/journey-events.publisher.js';
import { attachPhase5SocketIoEmitter } from './publishers/phase5-events.publisher.js';
import { ROOM_BUILDERS } from './rooms/room-names.js';
import { createSocketAuthMiddleware, type AuthenticatedSocket } from './socket-auth.js';
import { authorizeRoomJoin } from './socket-authorization.js';

export interface SocketServerHandle {
  io: SocketIOServer;
  close(): Promise<void>;
}

interface RoomJoinAck {
  ok: boolean;
  reason?: string;
}

export async function createSocketServer(
  httpServer: HttpServer,
  options: { enableRedisAdapter?: boolean } = {},
): Promise<SocketServerHandle> {
  const io = new SocketIOServer(httpServer, socketConfig);

  let pubClient: Redis | null = null;
  let subClient: Redis | null = null;

  if (options.enableRedisAdapter ?? true) {
    pubClient = createRedisClient('socket-pub');
    subClient = pubClient.duplicate();
    subClient.on('error', (error: Error) => {
      logger.error({ err: error, client: 'socket-sub' }, 'Socket.IO Redis subscriber error');
    });

    await Promise.all([pubClient.connect(), subClient.connect()]);
    io.adapter(createAdapter(pubClient, subClient));
    logger.info('Socket.IO Redis adapter attached');
  }

  io.use((socket, next) => {
    void createSocketAuthMiddleware()(socket as AuthenticatedSocket, next);
  });

  io.on('connection', (rawSocket) => {
    const socket = rawSocket as AuthenticatedSocket;
    const user = socket.data.user;
    const personalRoom = ROOM_BUILDERS.user(user.id);

    void socket.join(personalRoom);
    metricsRegistry.setActiveSockets(io.engine.clientsCount);
    logger.info({ socketId: socket.id, userId: user.id }, 'Authenticated socket connected');

    socket.on('room:join', (room: unknown, ack?: (response: RoomJoinAck) => void) => {
      if (typeof room !== 'string') {
        ack?.({ ok: false, reason: 'Room name must be a string' });
        return;
      }

      void authorizeRoomJoin(user, room)
        .then((decision) => {
          if (!decision.allowed) {
            logger.warn(
              { userId: user.id, room, reason: decision.reason },
              'Denied unauthorized Socket.IO room join attempt',
            );
            ack?.({ ok: false, reason: decision.reason });
            return;
          }

          return Promise.resolve(socket.join(room)).then(() => {
            ack?.({ ok: true });
          });
        })
        .catch((error: unknown) => {
          logger.error({ err: error, userId: user.id, room }, 'Error authorizing room join');
          ack?.({ ok: false, reason: 'Authorization check failed' });
        });
    });

    socket.on('room:leave', (room: unknown) => {
      if (typeof room === 'string' && room !== personalRoom) {
        void socket.leave(room);
      }
    });

    socket.on('disconnect', (reason) => {
      metricsRegistry.setActiveSockets(io.engine.clientsCount);
      logger.info({ socketId: socket.id, userId: user.id, reason }, 'Socket disconnected');
    });
  });

  attachSocketIoEmitter(io);
  attachBookingSocketIoEmitter(io);
  attachPhase5SocketIoEmitter(io);

  return {
    io,
    async close(): Promise<void> {
      attachSocketIoEmitter(null);
      attachBookingSocketIoEmitter(null);
      attachPhase5SocketIoEmitter(null);
      await new Promise<void>((resolve) => {
        void io.close(() => {
          resolve();
        });
      });

      const closeTasks: Promise<unknown>[] = [];
      if (pubClient && pubClient.status !== 'end') {
        const pub = pubClient;
        closeTasks.push(
          pub.quit().catch(() => {
            pub.disconnect();
          }),
        );
      }
      if (subClient && subClient.status !== 'end') {
        const sub = subClient;
        closeTasks.push(
          sub.quit().catch(() => {
            sub.disconnect();
          }),
        );
      }
      await Promise.all(closeTasks);

      logger.info('Socket.IO server closed');
    },
  };
}
