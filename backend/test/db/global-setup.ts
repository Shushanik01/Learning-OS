import { assertDisposableDatabase } from './guard.js';

// Runs once before any spec file is loaded, so a wrong database fails fast.
export function setup(): void {
  assertDisposableDatabase(process.env.TEST_DATABASE_URL);
}
