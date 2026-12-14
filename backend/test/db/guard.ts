/**
 * The database verification deletes every row, so it may only run on a
 * disposable database. Same rule as scripts/db-verify.mjs.
 */
export function assertDisposableDatabase(url: string | undefined): string {
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is not set. Run `npm run db:verify` with it pointing ' +
        'at an empty, disposable PostgreSQL database.',
    );
  }
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!/(?:^|[_-])(test|ci|verify)$/i.test(name)) {
    throw new Error(
      `Refusing to run: database "${name}" does not end in _test, _ci or _verify.`,
    );
  }
  return url;
}
