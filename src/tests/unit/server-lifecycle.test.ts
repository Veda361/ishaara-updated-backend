import { createServer } from 'node:net';
import { Server as SocketIOServer } from 'socket.io';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as database from '../../config/database.js';
import { env } from '../../config/env.js';
import * as redis from '../../config/redis.js';
import { queueRegistry } from '../../jobs/queues/queue-registry.js';
import * as socketServerModule from '../../realtime/socket-server.js';
import { startServer } from '../../server.js';

async function occupyEphemeralPort(): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, () => {
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Failed to obtain ephemeral test port');
  }

  return {
    port: address.port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

describe('Server startup & EADDRINUSE cleanup lifecycle', () => {
  const originalPort = env.PORT;

  afterEach(() => {
    (env as { PORT: number }).PORT = originalPort;
    vi.restoreAllMocks();
  });

  it('fails fast before connecting DB, Redis, queues, or Socket.IO when PORT is already in use', async () => {
    const blocker = await occupyEphemeralPort();
    (env as { PORT: number }).PORT = blocker.port;

    const connectDatabaseSpy = vi.spyOn(database, 'connectDatabase').mockResolvedValue(undefined);
    const connectRedisSpy = vi.spyOn(redis, 'connectRedis').mockResolvedValue(undefined);
    const initQueuesSpy = vi.spyOn(queueRegistry, 'initialize').mockResolvedValue(undefined);
    const createSocketSpy = vi.spyOn(socketServerModule, 'createSocketServer');

    try {
      await expect(startServer('api')).rejects.toThrow(/EADDRINUSE/);

      expect(connectDatabaseSpy).not.toHaveBeenCalled();
      expect(connectRedisSpy).not.toHaveBeenCalled();
      expect(initQueuesSpy).not.toHaveBeenCalled();
      expect(createSocketSpy).not.toHaveBeenCalled();
    } finally {
      await blocker.close();
    }
  });

  it('cleans up initialized database, Redis, queues, and Socket.IO handles if PORT becomes busy mid-startup', async () => {
    const reserved = await occupyEphemeralPort();
    const targetPort = reserved.port;
    await reserved.close();

    (env as { PORT: number }).PORT = targetPort;

    const connectDatabaseSpy = vi.spyOn(database, 'connectDatabase').mockResolvedValue(undefined);
    const disconnectDatabaseSpy = vi
      .spyOn(database, 'disconnectDatabase')
      .mockResolvedValue(undefined);
    const connectRedisSpy = vi.spyOn(redis, 'connectRedis').mockResolvedValue(undefined);
    const disconnectRedisSpy = vi.spyOn(redis, 'disconnectRedis').mockResolvedValue(undefined);
    const initQueuesSpy = vi.spyOn(queueRegistry, 'initialize').mockResolvedValue(undefined);
    const closeQueuesSpy = vi.spyOn(queueRegistry, 'close').mockResolvedValue(undefined);
    const socketCloseSpy = vi.fn().mockResolvedValue(undefined);

    const raceBlockers: ReturnType<typeof createServer>[] = [];
    const createSocketSpy = vi
      .spyOn(socketServerModule, 'createSocketServer')
      .mockImplementation(async () => {
        const blocker = createServer();
        raceBlockers.push(blocker);
        await new Promise<void>((resolve, reject) => {
          blocker.once('error', reject);
          blocker.listen(targetPort, () => {
            resolve();
          });
        });

        return {
          io: new SocketIOServer(),
          close: socketCloseSpy,
        };
      });

    try {
      await expect(startServer('api')).rejects.toThrow(/EADDRINUSE/);

      expect(connectDatabaseSpy).toHaveBeenCalledTimes(1);
      expect(connectRedisSpy).toHaveBeenCalledTimes(1);
      expect(initQueuesSpy).toHaveBeenCalledTimes(1);
      expect(createSocketSpy).toHaveBeenCalledTimes(1);

      expect(socketCloseSpy).toHaveBeenCalledTimes(1);
      expect(closeQueuesSpy).toHaveBeenCalledTimes(1);
      expect(disconnectRedisSpy).toHaveBeenCalledTimes(1);
      expect(disconnectDatabaseSpy).toHaveBeenCalledTimes(1);
    } finally {
      await Promise.all(
        raceBlockers.map(
          (blocker) =>
            new Promise<void>((resolve) => {
              blocker.close(() => {
                resolve();
              });
            }),
        ),
      );
    }
  });
});
