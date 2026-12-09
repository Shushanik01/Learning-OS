import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // ConfigModule validates the environment when AppModule is imported, so
    // the variables must exist before the spec file loads.
    env: { DATABASE_URL: 'postgresql://test:test@localhost:5432/test' },
  },
});
