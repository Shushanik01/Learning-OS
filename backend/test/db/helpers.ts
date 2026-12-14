import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../src/config/env.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { assertDisposableDatabase } from './guard.js';

/** The application's own PrismaService, wired like production (driver adapter). */
export function createPrismaService(): PrismaService {
  const url = assertDisposableDatabase(process.env.TEST_DATABASE_URL);
  const config = { get: () => url } as unknown as ConfigService<Env, true>;
  return new PrismaService(config);
}

/** Empties every table (not Prisma's migration history). */
export async function truncateAll(prisma: PrismaService): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  const list = tables.map((t) => `"${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}

/** The error a promise rejects with, or undefined if it resolves. */
export async function errorOf(promise: PromiseLike<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}
