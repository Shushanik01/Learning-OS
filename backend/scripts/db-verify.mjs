#!/usr/bin/env node
/**
 * Database Foundation verification (`npm run db:verify`).
 *
 * Runs, in order, against ONE disposable PostgreSQL database named by
 * TEST_DATABASE_URL:
 *   1. every migration applies (prisma migrate deploy);
 *   2. the migrated database has no drift from schema.prisma;
 *   3. the hand-written constraints Prisma cannot see are present;
 *   4. constraints, relations, defaults and error mapping behave as designed
 *      (Vitest suite in test/db/).
 * It stops at the first failing step and exits non-zero.
 *
 * Safety: the Vitest suite empties every table, so the database name must end
 * in _test, _ci or _verify. This is the same rule as test/db/guard.ts.
 */
import { spawnSync } from 'node:child_process';

const url = process.env.TEST_DATABASE_URL;
if (!url) {
  console.error(
    'TEST_DATABASE_URL is not set. Point it at an empty, disposable PostgreSQL\n' +
      'database, e.g. postgresql://user:pass@localhost:5432/learning_os_test',
  );
  process.exit(2);
}

const databaseName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
if (!/(?:^|[_-])(test|ci|verify)$/i.test(databaseName)) {
  console.error(
    `Refusing to run: database "${databaseName}" does not end in _test, _ci or _verify.\n` +
      'The verification deletes all rows, so it only runs on a disposable database.',
  );
  process.exit(2);
}

// Prisma's CLI reads DATABASE_URL / DIRECT_DATABASE_URL (prisma.config.ts):
// point both at the test database so no other database can be touched.
const env = { ...process.env, DATABASE_URL: url, DIRECT_DATABASE_URL: url };

const steps = [
  ['Migrations apply to the database', 'npx prisma migrate deploy'],
  [
    'No drift between migrations and schema.prisma',
    'npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code',
  ],
  [
    'Hand-written constraints are present',
    'npx prisma db execute --file prisma/verify-hand-written-constraints.sql',
  ],
  [
    'Constraints, relations and error mapping behave as designed',
    'npx vitest run --config ./vitest.config.db.ts',
  ],
];

for (const [index, [title, command]] of steps.entries()) {
  console.log(`\n[${index + 1}/${steps.length}] ${title}\n    $ ${command}`);
  const result = spawnSync(command, { env, stdio: 'inherit', shell: true });
  if (result.status !== 0) {
    console.error(`\nFAILED at step ${index + 1}: ${title}`);
    process.exit(result.status ?? 1);
  }
}
console.log(`\nDatabase foundation verified on "${databaseName}".`);
