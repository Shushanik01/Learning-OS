import { config } from 'dotenv';
import { defineConfig } from 'vitest/config';

// Storage integration tests: need the local Garage (`npm run storage:up`) and
// STORAGE_* plus TEST_STORAGE_FILES_BUCKET in backend/.env. They use only the
// test bucket (its name must end in -test).
config({ path: '.env', quiet: true });

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/storage/**/*.storage-spec.ts'],
    // One shared bucket: files must not run at the same time.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
