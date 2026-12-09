# API prefix and proxy agreement

Status: **Proposed.** Nothing here is approved or implemented. It must be
agreed before the first real endpoint is written, because every route, the
frontend base URL, the cookie rules, and the scheduler depend on it.

Labels follow [infrastructure-design.md](infrastructure-design.md):
**Confirmed** (decided by the Product Owner), **Proposed** (my recommendation,
needs approval), **Unverified** (not found in documentation or not tested).

## 1. Where things stand

| Item | Today |
|---|---|
| Frontend base URL | `VITE_API_BASE_URL`, default `/api` (relative, same origin) |
| Backend prefix | None. `GET /` returns a sample response |
| Same-origin proxy | Proposed (P5), not built, not tested |
| Job endpoints | Proposed path `/internal/jobs/*`, signed requests |

The frontend already assumes `/api`; the backend does not. Until they agree,
a proxied `/api/anything` reaches no route.

## 2. Decisions

| # | Decision | Status |
|---|---|---|
| A1 | The user API lives under the global prefix `/api`. | Proposed |
| A2 | The proxy **keeps** the prefix: `/api/:path*` is forwarded to `https://<backend>/api/:path*`. Nothing is stripped. | Proposed |
| A3 | No version segment (`/api/v1`). Frontend and backend ship together, so there is one contract. Add Nest URI versioning later only if a second client appears. | Proposed |
| A4 | Job endpoints live outside the prefix at `/internal/jobs/*`, are **not** proxied, and are authenticated only by the HMAC signature (design section 6.5). | Proposed |
| A5 | Liveness endpoint `GET /api/health` returns a static response and **never queries the database**, so monitoring cannot wake Neon. | Proposed |
| A6 | Swagger UI at `/api/docs`, enabled outside production, or behind a signed-in session if it is needed in production. | Proposed, open |
| A7 | No CORS. Browsers only call same-origin `/api`. | Proposed |
| A8 | In development, the Vite dev server proxies `/api` to `http://localhost:3000`, so the same relative base URL works locally. | Proposed |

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
| `/api/health` | Browser, uptime checks | Yes | Origin secret only |
| `/api/docs` | Developer | Yes | See A6 |
| `/internal/jobs/**` | Scheduler (Worker, GitHub Actions) | No, direct to backend | HMAC signature + timestamp |

The origin-secret check from design section 7.3 applies to `/api/**` only.
It must **not** apply to `/internal/jobs/**`: the scheduler calls the
backend directly, and it has no proxy to add that header. Without this split
the two protections from the infrastructure design would block each other.

Backend wiring (after approval), for reference:

```ts
app.setGlobalPrefix('api', { exclude: ['internal/{*path}'] });
```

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

1. Backend: `setGlobalPrefix('api', { exclude: ['internal/{*path}'] })`, move the
   sample route under it or remove it, add `GET /api/health`.
2. Frontend: `server.proxy` for `/api` in `vite.config.ts`; keep
   `VITE_API_BASE_URL=/api`.
3. Add `vercel.json` with the rewrite, after Q1 is settled.
4. Tests: one e2e test that `/api/health` responds and that a route outside
   the prefix returns 404.
5. Run the deployed-environment test plan in design section 7.3 before any
   authentication code depends on cookies.

## 7. Approval needed

Please confirm or change A1 to A8 and answer Q5. Q1 to Q4 need a test on a
deployed Vercel project; they cannot be settled by reading documentation.
