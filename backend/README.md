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

Required now: `DATABASE_URL`. `DIRECT_DATABASE_URL` is needed for migrations.
The remaining variables in `.env.example` are planned and will be validated
as their modules are added. Never commit `.env`.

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

## Conventions

- ESM: relative imports end in `.js`; there is no `__dirname`.
- Unit tests sit beside the code as `*.spec.ts`. Tests use `vi.fn()`.
- Environment variables are validated at startup in `src/config/env.ts`.
- Request input is validated by a global Zod pipe (`src/common/pipes/zod-validation.pipe.ts`). Declare a schema on every body, query and param: `@Body({ schema })`, `@Query({ schema })`, `@Param('id', { schema: z.uuid() })`. Object schemas use `z.strictObject` so unknown keys are rejected; an input without a schema answers 500.
- Logging is `nestjs-pino` (`src/config/logger.config.ts`): JSON lines in production, `pino-pretty` in development, silent in tests. Each request gets a server-generated id, returned as `X-Request-Id` and as `requestId` in error bodies. Only method, path and status are logged per request (no headers, bodies or query strings). Use Nest's `Logger`; never log secrets by hand, the redaction list in the config is a safety net only.
