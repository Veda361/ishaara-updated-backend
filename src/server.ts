import { createServer, type Server as HttpServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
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

async function assertPortAvailable(port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const probe = createNetServer();
    const onError = (error: NodeJS.ErrnoException) => {
      reject(error);
    };
    probe.once('error', onError);
    probe.listen(port, () => {
      probe.off('error', onError);
      probe.close((closeErr) => {
        if (closeErr) {
          reject(closeErr);
          return;
        }
        resolve();
      });
    });
  });
}

export async function startServer(roleOverride?: 'all' | 'api' | 'worker'): Promise<RunningServer> {
  const processRole = roleOverride ?? env.PROCESS_ROLE;
  const runHttp = processRole === 'all' || processRole === 'api';
  const runWorkers = processRole === 'all' || processRole === 'worker';

  let dbConnected = false;
  let redisConnected = false;
  let queuesInitialized = false;
  let workersRegistered = false;
  let heartbeatTimer: NodeJS.Timeout | null = null;
  let httpServer: HttpServer | undefined;
  let socketServer: SocketServerHandle | undefined;

  const cleanupResources = async (): Promise<void> => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }

    if (httpServer) {
      httpServer.closeIdleConnections();
    }

    if (socketServer) {
      await socketServer.close();
      socketServer = undefined;
    }

    if (httpServer && httpServer.listening) {
      const serverToClose = httpServer;
      serverToClose.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        serverToClose.close((error) => {
          if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
            reject(error);
            return;
          }
          resolve();
        });
      });
      logger.info('HTTP server closed');
    }

    if (workersRegistered) {
      await workerRegistry.close();
      workersRegistered = false;
    }
    if (queuesInitialized) {
      await queueRegistry.close();
      queuesInitialized = false;
    }
    if (redisConnected) {
      await disconnectRedis();
      redisConnected = false;
    }
    if (dbConnected) {
      await disconnectDatabase();
      dbConnected = false;
    }
  };

  try {
    if (runHttp) {
      await assertPortAvailable(env.PORT);
    }

    await connectDatabase();
    dbConnected = true;

    await connectRedis();
    redisConnected = true;

    await queueRegistry.initialize();
    queuesInitialized = true;

    if (runWorkers) {
      workersRegistered = true;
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

    if (runHttp) {
      const app = createApp();
      const srv = createServer(app);
      httpServer = srv;
      socketServer = await createSocketServer(srv);

      await new Promise<void>((resolve, reject) => {
        const onError = (error: NodeJS.ErrnoException) => {
          srv.off('listening', onListening);
          reject(error);
        };
        const onListening = () => {
          srv.off('error', onError);
          resolve();
        };
        srv.once('error', onError);
        srv.once('listening', onListening);
        srv.listen(env.PORT);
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
  } catch (error: unknown) {
    const errCode =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code)
        : undefined;
    if (errCode === 'EADDRINUSE') {
      logger.error(
        { port: env.PORT, processRole },
        `Port ${env.PORT} is already in use. Stop the existing backend process listening on port ${env.PORT} or configure a different PORT before restarting.`,
      );
    }
    await cleanupResources().catch((cleanupError: unknown) => {
      logger.warn({ err: cleanupError }, 'Error cleaning up resources after failed startup');
    });
    throw error;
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
      await cleanupResources();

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
