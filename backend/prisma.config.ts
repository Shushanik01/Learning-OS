import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Prisma 7 reads connection settings from this file, not from schema.prisma.
// Migrations use the direct (non-pooled) connection: schema changes should
// not go through a pooler.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // `prisma generate` runs in CI/build without a database, so the value may
    // be empty there. Migration commands need DIRECT_DATABASE_URL to be set.
    url: process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL ?? '',
  },
});
