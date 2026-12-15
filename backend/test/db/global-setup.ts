import { assertDisposableDatabase } from './guard.js';

export function setup(): void {
  assertDisposableDatabase(process.env.TEST_DATABASE_URL);
}
