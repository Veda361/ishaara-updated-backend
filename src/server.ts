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
import { publishWorkerHeartbeat } from './modules/operational-monitoring/operational-monitoring.service.js';
import { createSocketServer, type SocketServerHandle } from './realtime/socket-server.js';

export interface RunningServer {
  httpServer?: HttpServer;
  socketServer?: SocketServerHandle;
  shutdown(signal: string): Promise<void>;
}

export async function startServer(roleOverride?: 'all' | 'api' | 'worker'): Promise<RunningServer> {
  const processRole = roleOverride ?? env.PROCESS_ROLE;
  const runHttp = processRole === 'all' || processRole === 'api';
  const runWorkers = processRole === 'all' || processRole === 'worker';

  await connectDatabase();
  await connectRedis();
  await queueRegistry.initialize();

  let heartbeatTimer: NodeJS.Timeout | null = null;

  if (runWorkers) {
    await registerPhase2Workers(workerRegistry);
    await registerPhase3Workers(workerRegistry);
    await registerPhase4Workers(workerRegistry);
    await registerPhase5Workers(workerRegistry);
    await registerFoundationSchedulers(queueRegistry);

    await publishWorkerHeartbeat(processRole);
    heartbeatTimer = setInterval(() => {
      void publishWorkerHeartbeat(processRole).catch((err: unknown) => {
        logger.warn({ err }, 'Failed to publish worker heartbeat');
      });
    }, env.WORKER_HEARTBEAT_INTERVAL_SECONDS * 1000);
    heartbeatTimer.unref();
  }

  let httpServer: HttpServer | undefined;
  let socketServer: SocketServerHandle | undefined;

  if (runHttp) {
    const app = createApp();
    const srv = createServer(app);
    httpServer = srv;
    socketServer = await createSocketServer(srv);

    await new Promise<void>((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(env.PORT, () => {
        srv.off('error', reject);
        resolve();
      });
    });

    logger.info(
      {
        port: env.PORT,
        apiPrefix: env.API_PREFIX,
        env: env.NODE_ENV,
        processRole,
      },
      'ISHAARA backend HTTP server listening',
    );
  } else {
    logger.info({ env: env.NODE_ENV, processRole }, 'ISHAARA background worker process running');
  }

  let isShuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;

    logger.info({ signal, processRole }, 'Graceful shutdown initiated');

    const forceTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, 15_000);
    forceTimer.unref();

    try {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }

      if (httpServer) {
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
      }

      if (socketServer) {
        await socketServer.close();
      }
      if (runWorkers) {
        await workerRegistry.close();
      }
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
    ...(httpServer ? { httpServer } : {}),
    ...(socketServer ? { socketServer } : {}),
    shutdown,
  };
}
