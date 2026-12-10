import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

const migrationUrl = process.env['DATABASE_URL_UNPOOLED']?.trim();

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: migrationUrl && migrationUrl.length > 0 ? migrationUrl : env('DATABASE_URL'),
  },
});
