import { readFileSync } from 'node:fs';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../src/config/env.js';
import { FIXED_DIRECTIONS } from '../../src/directions/fixed-directions.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { assertDisposableDatabase } from './guard.js';

export function createPrismaService(): PrismaService {
  const url = assertDisposableDatabase(process.env.TEST_DATABASE_URL);
  const config = { get: () => url } as unknown as ConfigService<Env, true>;
  return new PrismaService(config);
}

export async function truncateAll(prisma: PrismaService): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  const list = tables.map((t) => `"${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}

/**
 * truncateAll() also removes the fixed directions that the migration created.
 * Tests that need them (by slug) put them back with this, exactly as the
 * migration does.
 */
export async function seedFixedDirections(prisma: PrismaService): Promise<void> {
  for (const { slug, name } of FIXED_DIRECTIONS) {
    await prisma.learningDirection.upsert({
      where: { slug },
      create: { slug, name },
      update: {},
    });
  }
}

const DSA_MIGRATION = readFileSync(
  new URL('../../prisma/migrations/20261231100000_dsa/migration.sql', import.meta.url),
  'utf8',
);

/**
 * Puts the 14 seeded DSA patterns back after truncateAll(): runs the seed part of the DSA
 * migration (from its direction INSERT to the end), exactly as the migration does. Needs the
 * `dsa` direction, so call seedFixedDirections() first (the INSERT would also create it).
 */
export async function seedDsaPatterns(prisma: PrismaService): Promise<void> {
  const start = DSA_MIGRATION.indexOf('INSERT INTO "learning_directions"');
  if (start < 0) throw new Error('Seed part not found in the DSA migration');
  await prisma.$executeRawUnsafe(DSA_MIGRATION.slice(start));
}

export async function errorOf(promise: PromiseLike<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}
