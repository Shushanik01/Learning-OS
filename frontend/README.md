# Learning OS — Frontend

React 19 + TypeScript single-page app built with Vite. Requirements are in
[`../docs/SRS.md`](../docs/SRS.md).

## Stack

React 19, TypeScript, Vite 8, Redux Toolkit with RTK Query, React Router,
Zod, Vitest + React Testing Library, Playwright (installed, not configured
yet), oxlint.

## Setup

```bash
cd frontend
npm ci
cp .env.example .env.local   # optional; defaults work for local development
npm run dev
```

`VITE_*` variables are embedded in the browser bundle, so never put secrets
in them. API requests go to `VITE_API_BASE_URL` (default `/api`, a
same-origin path). They are validated once at startup in
`src/config/env.ts`; a malformed value fails the app immediately, and code
reads `env` from there instead of `import.meta.env`.

In development the Vite server forwards `/api` to the backend
(`http://localhost:3000`, or `DEV_API_PROXY_TARGET` if the backend uses another
port), so the default `VITE_API_BASE_URL=/api` works with no CORS. Start the
backend first (`cd backend && npm run start:dev`).

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Type-check (`tsc -b`) and build to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run lint` | oxlint |
| `npm test` | Run Vitest once |
| `npm run test:watch` | Vitest in watch mode |

## API errors

All failures of API calls are handled in one place, so features never inspect
HTTP statuses themselves.

- `src/services/base-query.ts` is the only code that talks to the network. It
  sets a 15 s timeout, repeats a **read** (GET/HEAD) up to twice when the server
  cannot be reached or answers 502/503/504, and **never repeats a write**
  (repeating a POST could create a record twice).
- `src/services/api-error.ts` turns every failure into one plain `ApiError`:
  `{ kind, status?, code, message, errors, requestId?, retryable }`. It reads
  the backend's error body (`code`, `message`, `errors`, `requestId`), and also
  copes with a lost connection, a timeout, and a non-JSON page from the proxy.
  5xx wording from the server is never shown; the user sees a fixed text and
  the `requestId` to quote.
- In a component, `error` from an RTK Query hook is already an `ApiError`. Show
  it with `<ApiErrorMessage error={error} onRetry={refetch} />` (message,
  validation problems, reference id, "Try again" when it can help), or branch on
  `error.code` (for example `CONFLICT`, `NOT_FOUND`, `VALIDATION_FAILED`).

Not built yet, because there is no sign-in: reacting globally to
`UNAUTHORIZED` (sending the user to the login page). That belongs in
`createBaseQuery`, the one place every response passes through.

## Structure

```text
src/
├── app/          store, typed hooks, router, navigation list
├── components/   shared UI (layout, placeholders)
├── services/     RTK Query API slice (`api.ts`)
└── test/         Vitest setup
```

- The sidebar and the routes are both generated from
  `src/app/navigation.ts`, in the order approved in the SRS.
- Feature modules add endpoints with `api.injectEndpoints(...)` so the store
  keeps a single RTK Query cache.
- Every section is currently a placeholder page.
- Tests sit beside the code as `*.test.ts(x)`.
