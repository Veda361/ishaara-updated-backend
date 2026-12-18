import { diagnoseDatabaseConnection } from '../src/config/db-diagnostics.js';
import { disconnectDatabase, prisma } from '../src/config/database.js';
import { env } from '../src/config/env.js';

async function main() {
  const pooledReport = await diagnoseDatabaseConnection({
    label: 'DATABASE_URL (Pooled Runtime)',
    connectionString: env.DATABASE_URL,
    timeoutMs: env.DB_POOL_CONNECTION_TIMEOUT_MS,
    prismaProbe: () => prisma.$queryRaw`SELECT NOW() AS now, current_database(), current_user`,
  });

  const unpooledReport = await diagnoseDatabaseConnection({
    label: 'DATABASE_URL_UNPOOLED (Direct Migrations)',
    connectionString: env.DATABASE_URL_UNPOOLED,
    timeoutMs: env.DB_POOL_CONNECTION_TIMEOUT_MS,
  });

  const reports = [pooledReport, unpooledReport];
  process.stdout.write(`${JSON.stringify({ reports }, null, 2)}\n`);

  const runtimeHealthy =
    pooledReport.urlValid &&
    pooledReport.dns.ok &&
    pooledReport.tcp.ok &&
    pooledReport.postgres.ok &&
    Boolean(pooledReport.prisma?.ok);

  if (!runtimeHealthy) {
    process.exitCode = 1;
  }
}

try {
  await main();
} finally {
  await disconnectDatabase().catch(() => {});
}
