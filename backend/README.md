# Learning OS — Backend

NestJS modular monolith (TypeScript, ESM) with PostgreSQL through Prisma.
Requirements are in [`../docs/SRS.md`](../docs/SRS.md); hosting and storage
design is in [`../docs/architecture/infrastructure-design.md`](../docs/architecture/infrastructure-design.md).

## Stack

NestJS 12, Prisma 7 (`@prisma/adapter-pg`), PostgreSQL (Neon), Zod,
Vitest + Supertest, oxlint, Argon2id and otplib (authentication, not wired in
yet), AWS SDK S3 client for Cloudflare R2 (not wired in yet).

## Setup

```bash
cd backend
npm ci
cp .env.example .env     # then fill in values
npm run prisma:generate  # generates src/generated/prisma (git-ignored)
```

## Configuration

Variables are validated at startup by `src/config/env.ts` (Zod). A missing or
malformed value stops the app with an error that names the variable and the
rule, never the value. `.env.example` lists every planned variable and marks
the ones that are validated. Never commit `.env`.

| Variable | Rule |
|---|---|
| `DATABASE_URL` | Always required; a `postgres://` or `postgresql://` URL |
| `NODE_ENV`, `PORT` | Optional; default `development` and `3000` |
| `DIRECT_DATABASE_URL` | Used by Prisma migrations only (read in `prisma.config.ts`) |
| `APP_ORIGIN` | Origin with no path (`https://app.example.com`); `https` in production |
| `SESSION_SECRET`, `ORIGIN_SECRET`, `JOB_HMAC_SECRET` | 32+ characters |
| `TOTP_ENCRYPTION_KEY` | Base64 of exactly 32 bytes |

Outside production `APP_ORIGIN` and the four secrets may be left empty (an
empty `KEY=` means unset), but a value that is set is always checked. **In
production all five are required.** When a module starts using one of them it
should make it required in every environment, and new variables are added to
the schema in the same change that first reads them.

Production values are set as Environment Variables in the hosting dashboard
(Vercel), not in a file. Generate a secret with
`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
Read configuration through `ConfigService<Env, true>`, not `process.env`
(`prisma.config.ts` is the one exception: the Prisma CLI runs outside Nest).

## Scripts

| Command | Purpose |
|---|---|
| `npm run start:dev` | Run with watch mode (port `PORT`, default 3000) |
| `npm run build` | `prisma generate` then `nest build` |
| `npm run start:prod` | Run the compiled app from `dist/` |
| `npm run lint` | oxlint with type-aware rules |
| `npm test` | Unit tests (`src/**/*.spec.ts`) |
| `npm run test:e2e` | End-to-end tests (`test/*.e2e-spec.ts`), no database needed |
| `npm run prisma:validate` | Validate `prisma/schema.prisma` |
| `npm run prisma:migrate:dev` | Create/apply a migration in development |
| `npm run prisma:migrate:deploy` | Apply committed migrations (CI, production) |
| `npm run format` | Prettier |

## Database

- Schema: [`prisma/schema.prisma`](prisma/schema.prisma). Connection settings
  live in [`prisma.config.ts`](prisma.config.ts) (Prisma 7 does not read the
  URL from the schema).
- Migrations: `prisma/migrations/`. The first migration also contains
  hand-written constraints Prisma cannot express (CHECKs, case-insensitive
  tag uniqueness, `NULLS NOT DISTINCT`). When you change the schema, keep
  those statements.
- Prisma does not see those hand-written objects: a dropped or weakened one
  produces no drift. When a migration touches `topics`, `tags` or the file
  tables, re-check them by hand. CI runs
  `prisma/verify-hand-written-constraints.sql` and a schema-drift check
  after applying the migrations.
- Requires PostgreSQL 15 or newer.
- The schema currently covers the core data model, authentication, settings
  and activity history. Other tables are added with their modules.
- The Prisma client is generated into `src/generated/prisma` and is not
  committed. Run `npm run prisma:generate` after installing or changing the
  schema (`npm run build` does it for you).

### Verifying the database

`npm run db:verify` checks the database foundation on a real PostgreSQL. It
needs `TEST_DATABASE_URL`, pointing at an **empty, disposable** database whose
name ends in `_test`, `_ci` or `_verify` (for example
`postgresql://user:pass@localhost:5432/learning_os_test`). The suite empties
every table, so it refuses any other name, and Prisma's CLI is pointed at that
same database for the whole run. It stops at the first failing step:

1. `prisma migrate deploy` applies every migration.
2. `prisma migrate diff --exit-code`: the migrated database has no drift from
   `schema.prisma` (exit code 2 on any difference).
3. `prisma/verify-hand-written-constraints.sql`: the objects Prisma cannot see
   still exist.
4. `npm run test:db` (`test/db/`): the constraints actually *behave*: sibling
   topic names (roots included), case-insensitive tags, colour and file-size
   CHECKs, same-direction parent rule, RESTRICT and cascades, and that real
   database errors become the right API errors (409 / 404 / 500). It also boots
   the whole app and calls `/api/health/ready`.

CI runs steps 1-3 and then `npm run test:db` against its PostgreSQL service.
Locally, start any PostgreSQL 15+ (for example
`docker run -e POSTGRES_PASSWORD=pw -p 5432:5432 postgres:17`), create the
database, and run the command.

## Local file storage

Files (PDF, DOC, DOCX) go to S3-compatible storage: Cloudflare R2 in
production, [Garage](https://garagehq.deuxfleurs.fr/) in Docker locally. It is
optional: without the `STORAGE_*` variables the app starts and the file
endpoints answer 503. Docker must be running.

| Command | Purpose |
|---|---|
| `npm run storage:up` | Create or start the container and configure the buckets (safe to repeat) |
| `npm run storage:down` | Stop the container; the files stay in the Docker volumes |
| `npm run storage:status` | Show whether the container is running |
| `npm run test:storage` | Integration tests of `S3ObjectStorage` against the local Garage |

`storage:up` creates:

- the container `learning-os-storage`, reachable only from this computer
  (`127.0.0.1:3900`), with the volumes `learning-os-storage-meta` and
  `learning-os-storage-data`;
- the buckets `learning-os-files` (development) and `learning-os-files-test`
  (used only by `npm run test:storage`);
- on both buckets, CORS for `APP_ORIGIN` (add more origins with
  `npm run storage:up -- --origin=https://...`), so the browser can upload and
  download directly, and a lifecycle rule that deletes anything left under
  `pending/` after one day;
- the missing `STORAGE_*`, `TEST_STORAGE_FILES_BUCKET` and `GARAGE_RPC_SECRET`
  lines in `.env`, with freshly generated keys (nothing is printed).

`npm run test:storage` needs the container running and refuses to start unless
`TEST_STORAGE_FILES_BUCKET` ends in `-test`. It writes random keys to that
bucket and deletes them again; it never touches `learning-os-files`.

## Conventions

- ESM: relative imports end in `.js`; there is no `__dirname`.
- Unit tests sit beside the code as `*.spec.ts`. Tests use `vi.fn()`.
- Environment variables are validated at startup in `src/config/env.ts`.
- Routes live under the `/api` prefix, except `/internal/*` (scheduler job endpoints, signed, never proxied). HTTP setup (prefix, CORS, JSON 404 for unknown paths) is in `src/config/http.ts` and is shared by `main.ts` and the e2e tests: call `configureHttp(app, ...)` before `app.init()` and `finalizeHttp(app)` after it. CORS allows only `APP_ORIGIN`. Details: `docs/architecture/api-routing.md`.
- Request input is validated by a global Zod pipe (`src/common/pipes/zod-validation.pipe.ts`). Declare a schema on every body, query and param: `@Body({ schema })`, `@Query({ schema })`, `@Param('id', { schema: z.uuid() })`. Object schemas use `z.strictObject` so unknown keys are rejected; an input without a schema answers 500.
- Logging is `nestjs-pino` (`src/config/logger.config.ts`): JSON lines in production, `pino-pretty` in development, silent in tests. Each request gets a server-generated id, returned as `X-Request-Id` and as `requestId` in error bodies. Only method, path and status are logged per request (no headers, bodies or query strings). Use Nest's `Logger`; never log secrets by hand, the redaction list in the config is a safety net only.
