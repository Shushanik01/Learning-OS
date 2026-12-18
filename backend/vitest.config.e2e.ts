import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // ConfigModule validates the environment when AppModule is imported, so
    // the variables must exist before the spec file loads.
    env: {
      DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
      // The auth module refuses to start without these (fixed test values, not secrets).
      SESSION_SECRET: 'test-session-secret-test-session-secret',
      TOTP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      SETUP_TOKEN: 'test-setup-token-test-setup-token-123',
    },
  },
});
