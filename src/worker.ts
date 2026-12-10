import { logger } from './config/logger.js';
import { startServer } from './server.js';

startServer('worker').catch((error: unknown) => {
  logger.fatal({ err: error }, 'Failed to start ISHAARA worker process');
  process.exit(1);
});
