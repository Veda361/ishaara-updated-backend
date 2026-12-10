import { createServer, type Server as HttpServer } from 'node:http';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectRedis, disconnectRedis } from './config/redis.js';
import { queueRegistry } from './jobs/queues/queue-registry.js';
import { registerFoundationSchedulers } from './jobs/schedulers/scheduler-registry.js';
import { registerPhase2Workers } from './jobs/workers/phase2-workers.js';
import { registerPhase3Workers } from './jobs/workers/phase3-workers.js';
import { registerPhase4Workers } from './jobs/workers/phase4-workers.js';
import { registerPhase5Workers } from './jobs/workers/phase5-workers.js';
import { workerRegistry } from './jobs/workers/worker-factory.js';
import { createSocketServer, type SocketServerHandle } from './realtime/socket-server.js';

export interface RunningServer {
  httpServer: HttpServer;
  socketServer: SocketServerHandle;
  shutdown(signal: string): Promise<void>;
}

export async function startServer(): Promise<RunningServer> {
  await connectDatabase();
  await connectRedis();
  await queueRegistry.initialize();
  await registerPhase2Workers(workerRegistry);
  await registerPhase3Workers(workerRegistry);
  await registerPhase4Workers(workerRegistry);
  await registerPhase5Workers(workerRegistry);
  await registerFoundationSchedulers(queueRegistry);

  const app = createApp();
  const httpServer = createServer(app);
  const socketServer = await createSocketServer(httpServer);

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(env.PORT, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  logger.info(
    {
      port: env.PORT,
      apiPrefix: env.API_PREFIX,
      env: env.NODE_ENV,
    },
    'ISHAARA backend server listening',
  );

  let isShuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;

    logger.info({ signal }, 'Graceful shutdown initiated');

    const forceTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, 15_000);
    forceTimer.unref();

    try {
      await new Promise<void>((resolve, reject) => {
        httpServer.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
      logger.info('HTTP server closed');

      await socketServer.close();
      await workerRegistry.close();
      await queueRegistry.close();
      await disconnectRedis();
      await disconnectDatabase();

      clearTimeout(forceTimer);
      logger.info('Graceful shutdown completed');
      process.exit(0);
    } catch (error) {
      clearTimeout(forceTimer);
      logger.error({ err: error }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });

  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  process.on('unhandledRejection', (reason: unknown) => {
    logger.error({ err: reason }, 'Unhandled promise rejection');
    void shutdown('unhandledRejection');
  });

  process.on('uncaughtException', (error: Error) => {
    logger.fatal({ err: error }, 'Uncaught exception');
    void shutdown('uncaughtException');
  });

  return {
    httpServer,
    socketServer,
    shutdown,
  };
}
