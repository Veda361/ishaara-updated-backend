import type { ServerOptions } from 'socket.io';
import { env } from './env.js';

export const socketConfig: Partial<ServerOptions> = {
  path: '/socket.io',
  cors: {
    origin: env.CORS_ALLOWED_ORIGINS,
    credentials: true,
  },
  pingTimeout: 20_000,
  pingInterval: 25_000,
  transports: ['websocket', 'polling'],
  allowEIO3: false,
};

