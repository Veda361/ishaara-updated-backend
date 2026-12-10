import { logger } from './config/logger.js';
import { startServer } from './server.js';

startServer().catch((error: unknown) => {
  logger.fatal({ err: error }, 'Failed to start ISHAARA backend server');
  process.exit(1);
});

