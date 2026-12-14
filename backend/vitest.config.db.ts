import { defineConfig } from 'vitest/config';

// Database verification: needs a real, empty PostgreSQL (TEST_DATABASE_URL).
// Run it through `npm run db:verify`, which applies the migrations first.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/db/**/*.db-spec.ts'],
    globalSetup: ['./test/db/global-setup.ts'],
    // One shared database: files must not run at the same time.
    fileParallelism: false,
    testTimeout: 30_000,
    // AppModule validates its environment on import, so the app under test
    // must see the test database as DATABASE_URL before any spec loads.
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? '' },
  },
});
