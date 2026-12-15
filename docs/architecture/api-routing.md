# API prefix and proxy agreement

Status: **Partly implemented.** A1, A5, A7 and A8 were requested by the Product
Owner and are implemented (section 2, marked *Implemented*). Everything else
is still **Proposed** and must be agreed before the first real endpoint is
written, because every route, the frontend base URL, the cookie rules, and the
scheduler depend on it.

Labels follow [infrastructure-design.md](infrastructure-design.md):
**Confirmed** (decided by the Product Owner), **Proposed** (my recommendation,
needs approval), **Unverified** (not found in documentation or not tested).

## 1. Where things stand

| Item | Today |
|---|---|
| Frontend base URL | `VITE_API_BASE_URL`, default `/api` (relative, same origin) |
| Backend prefix | `/api` (`src/config/http.ts`). The sample `GET /` route was removed |
| CORS | Exactly one origin, `APP_ORIGIN`, with credentials (A7) |
| Same-origin proxy | Proposed (P5), not built, not tested |
| Job endpoints | Proposed path `/internal/jobs/*`, signed requests |

The frontend assumes `/api` and the backend now serves it, so a proxied
`/api/...` reaches the real routes. The production proxy (A2) is still not built; in development the Vite proxy (A8) does the same job.

## 2. Decisions

| # | Decision | Status |
|---|---|---|
| A1 | The user API lives under the global prefix `/api`. | **Implemented** |
| A2 | The proxy **keeps** the prefix: `/api/:path*` is forwarded to `https://<backend>/api/:path*`. Nothing is stripped. | Proposed |
| A3 | No version segment (`/api/v1`). Frontend and backend ship together, so there is one contract. Add Nest URI versioning later only if a second client appears. | Proposed |
| A4 | Job endpoints live outside the prefix at `/internal/jobs/*`, are **not** proxied, and are authenticated only by the HMAC signature (design section 6.5). | Proposed |
| A5 | Two health endpoints. `GET /api/health/live` (liveness) returns a static response and **never queries the database**, so monitoring cannot wake Neon. `GET /api/health/ready` (readiness) runs `SELECT 1` and so **can wake Neon**: it is for deploy checks and smoke tests, never for uptime monitoring. | **Implemented** |
| A6 | Swagger UI at `/api/docs`, enabled outside production, or behind a signed-in session if it is needed in production. | Proposed, open |
| A7 | CORS allows **only** `APP_ORIGIN` (never `*`, never a reflected `Origin`), with credentials, methods `GET HEAD POST PUT PATCH DELETE`, request headers `Content-Type` and `Accept`, and `X-Request-Id` exposed. With no `APP_ORIGIN` set, no origin is allowed. In production the browser is same-origin through the proxy, so CORS does not take part; it matters for local development with a direct backend URL and for direct checks. This replaces the earlier "no CORS" proposal. | **Implemented** |
| A8 | In development, the Vite dev server proxies `/api` to `http://localhost:3000`, so the same relative base URL works locally. | **Implemented** (`frontend/vite.config.ts`, target overridable with `DEV_API_PROXY_TARGET`) |

### Why keep the prefix (A2)

- A direct call to the backend and a call through the proxy use the same
  path, so logs, Swagger, tests and `curl` examples match.
- The rewrite is one line with no path mapping to get wrong.
- Stripping would mean the backend serves `/learning-directions` while the
  browser sees `/api/learning-directions`. Two names for one route.

## 3. Route map

| Path | Reached by | Proxied | Auth |
|---|---|---|---|
| `/api/**` | Browser (frontend) | Yes | Session cookie, CSRF, origin secret |
| `/api/health/live` | Uptime checks | Yes | Origin secret only |
| `/api/health/ready` | Deploy checks, smoke tests (not monitoring) | Yes | Origin secret only |
| `/api/docs` | Developer | Yes | See A6 |
| `/internal/jobs/**` | Scheduler (Worker, GitHub Actions) | No, direct to backend | HMAC signature + timestamp |

The origin-secret check from design section 7.3 applies to `/api/**` only.
It must **not** apply to `/internal/jobs/**`: the scheduler calls the
backend directly, and it has no proxy to add that header. Without this split
the two protections from the infrastructure design would block each other.

Backend wiring (implemented in `src/config/http.ts`, called from `main.ts`):

```ts
app.setGlobalPrefix('api', { exclude: ['internal/{*path}'] });
app.enableCors(/* only APP_ORIGIN, with credentials */);
```

Two details found while building it:

- Nest answers "no such route" itself only for paths **under** the prefix.
  Anything else (for example `/things`) would get Express's default HTML page,
  so `finalizeHttp(app)` runs after `app.init()` and sends those requests
  through the same exception filter. Every unknown path answers the common
  JSON error shape with a `requestId`.
- Swagger stays at `/api/docs`; the generated document lists the paths with
  the prefix (`/api/...`).

## 4. Proxy configuration

Rewrite target (illustrative, hostnames are placeholders):

```json
{
  "rewrites": [
    { "source": "/api/:path*", "destination": "https://BACKEND_HOST/api/:path*" }
  ]
}
```

- A rewrite keeps the browser address unchanged, so the session cookie
  (`__Host-` prefix, `Path=/`, no `Domain`) belongs to the frontend origin.
  **Documented.**
- Proxied requests time out after 120 seconds. API calls must finish well
  inside that. Long work (backup) runs in GitHub Actions, not in a request.
  **Documented.**
- Request bodies reach Vercel Functions up to 4.5 MB. JSON API requests are
  far below that. File bytes never use `/api`; they go straight to R2 through
  presigned URLs. **Documented.**

## 5. Open points that block or change this agreement

| # | Question | Status |
|---|---|---|
| Q1 | **Where does the origin secret come from?** `vercel.json` is committed to the repository, so a secret header value cannot live there. Whether a rewrite can read it from an environment variable, or whether a Routing Middleware (which counts against Hobby limits) is needed, was not found in the documentation. | **Unverified** |
| Q2 | Does `Set-Cookie` pass back through the rewrite unchanged, and does `Cookie` pass forward? | **Unverified** (design 7.1) |
| Q3 | Which `Origin` and `Host` does the backend see? The backend should compare `Origin` with the configured `APP_ORIGIN`, never with `Host`, because `Host` is the backend's own address after the proxy. | **Unverified** |
| Q4 | Client IP for the three-failure lockout. Behind two hops, `X-Forwarded-For` may not carry the real address. Proposed fallback: throttle per account and use the IP only as a best-effort extra. | **Unverified** |
| Q5 | Is the backend a separate Vercel project (its own `*.vercel.app` address, protected by the origin secret) or part of the frontend project? A separate project is assumed here. | Open |
| Q6 | The Cloudflare Pages alternative has no equivalent rewrite to an external API and was not evaluated, so this agreement assumes the frontend stays on Vercel (design P5). | Open |

## 6. What changes once this is approved

Small, in this order:

1. ~~Backend: prefix, remove the sample route, health under the prefix.~~
   **Done.** `test/http.e2e-spec.ts` covers the prefix, the unprefixed
   `/internal/*` rule, JSON 404s outside the prefix, and CORS.
2. ~~Frontend: `server.proxy` for `/api` in `vite.config.ts` (A8).~~ **Done.**
   Keep `VITE_API_BASE_URL=/api`. Calling the backend directly
   (`VITE_API_BASE_URL=http://localhost:3000/api` with `APP_ORIGIN=http://localhost:5173`
   in the backend `.env`) still works and is what CORS is for.
3. Add `vercel.json` with the rewrite, after Q1 is settled.
4. Run the deployed-environment test plan in design section 7.3 before any
   authentication code depends on cookies.

## 7. Approval needed

Please confirm or change A2 to A4 and A6 (A1, A5, A7 and A8 are implemented) and answer Q5. Q1 to Q4 need a test on a
deployed Vercel project; they cannot be settled by reading documentation.
