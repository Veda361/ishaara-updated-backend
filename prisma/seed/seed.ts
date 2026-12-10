import { logger } from '../../src/config/logger.js';

/**
 * Non-destructive database seed entry point.
 * Intentionally contains no destructive operations or production dummy users.
 */
async function main(): Promise<void> {
  logger.info('ISHAARA seed runner initialized. No baseline seed records defined for Phase 1.');
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Database seed failed');
  process.exit(1);
});

