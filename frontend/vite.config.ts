import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Read at config time only (no VITE_ prefix), so it never reaches the browser.
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react()],
    server: {
      // Mirrors the production rewrite (api-routing.md, A2 and A8): same origin, path kept.
      proxy: {
        '/api': {
          target: env.DEV_API_PROXY_TARGET || 'http://localhost:3000',
        },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      // An absolute URL, because Node's Request cannot resolve the relative default '/api'.
      env: { VITE_API_BASE_URL: 'http://api.test/api' },
      // The longest flows (typing a note, then several refetches) take about 2 s
      // alone and over 5 s when every test file runs in parallel. The 5 s default
      // made them fail at random; 15 s still catches a test that really hangs.
      testTimeout: 15_000,
    },
  }
})
