# Learning OS — Infrastructure Design and Free-Tier Feasibility

Status: draft for Product Owner review, 9 December 2026. Nothing in this document is implemented yet.

Provider limits were checked against official documentation on 8 and 9 December 2026. They can change, so check them again before implementation and before launch.

## How to read this document

| Label | Meaning |
|---|---|
| **Confirmed** | A Product Owner decision. |
| **Proposed** | A design suggested here. It needs Product Owner approval before implementation. |
| **Unverified** | It depends on provider behavior that official documentation does not state. It must be tested. |

Existing product requirements are unchanged. Where a proposal affects wording in the SRS, it is listed in [section 2.3](#23-existing-text-affected-by-these-decisions).

---

## 1. Summary

The free-tier stack can run Learning OS at $0 per month at the expected personal scale, but only with these design choices:

1. **Files go directly from the browser to R2.** Vercel Functions accept at most 4.5 MB per request, so a 25 MB file cannot pass through them.
2. **Backups store each unchanged file once.** Keeping 42 full file archives would fill R2's free 10 GB with about 220 MB of user files. Storing each file once leaves room for about 4.5 GB of files.
3. **Scheduling does not use Vercel Cron.** It runs once a day with up to an hour of drift on the Hobby plan. An external scheduler is needed for the daily reminder and the 02:00 backup.
4. **The database must not be polled.** A query every minute keeps Neon awake all month and uses about 183 of the 100 included compute hours.

Section 9 has the numbers. Section 10 lists what is still unresolved.

---

## 2. Decisions

### 2.1 Confirmed

- Files upload directly from the browser to Cloudflare R2 using backend-generated presigned URLs. File contents never pass through Vercel Functions.
- The 25 MB maximum file size and the PDF, DOC, and DOCX restriction are preserved.
- The backend verifies upload completion and metadata, and validates file ownership, MIME type, extension, and file signature.
- The approved backup retention is preserved: 30 daily and 12 monthly backups. It is not reduced without Product Owner approval.
- The 02:00 backup, the configured daily reminder time, and catch-up backup after downtime are preserved.
- Scheduled endpoints are protected with a secret and idempotency controls, and backup execution is recorded and verified.
- Cookie-based authentication is kept where technically appropriate, with HttpOnly, Secure, SameSite, CSRF protection, and origin validation.
- Storage, Class A, and Class B usage are monitored. User files and backup archives stay logically separate. There are no automatic upgrades, and any paid usage needs explicit Product Owner approval.

### 2.2 Proposed (needs approval)

| # | Proposal | Section |
|---|---|---|
| P1 | Keep backups as a manifest plus content-addressed file copies in a separate backup bucket, instead of a full archive per backup. | 5 |
| P2 | Run backups in a GitHub Actions workflow, not in a Vercel Function. | 5.4 |
| P3 | Use a Cloudflare Worker cron trigger as the external scheduler for reminders and for starting backups. | 6 |
| P4 | Keep the reminder schedule in a small R2 object so the Worker can decide without waking the database. | 6.4 |
| P5 | Proxy the API under the frontend's address with Vercel Rewrites. | 7 |
| P6 | Refuse new uploads when stored data nears the free allowance. | 8 |
| P7 | Add technical tables for job idempotency. | 6.5 |

### 2.3 Existing text affected by these decisions

| Existing text | Effect |
|---|---|
| "Access R2 only from the NestJS backend" (SRS) | Confirmed change: the backend holds all credentials, and the browser uploads only through short-lived presigned URLs it issues. |
| "Files backup: archive, for example tar.gz" (SRS, marked as a technical proposal) | P1 replaces the archive with a manifest plus file copies. The requirement that database and files are restored to the same recovery point stays. |
| "No automatic expiration of user-uploaded documents" | Unchanged. The design adds a lifecycle rule only for unfinished uploads under a `pending/` prefix, which are not yet user documents. Confirm this reading. |
| "Managed deletion workflow" for files (SRS 3.6) | Under P1 a deleted file's object is kept until no retained backup references it, up to 12 months. |

---

## 3. Architecture overview

```text
Browser (desktop / mobile)
   |  same-origin /api   (Vercel Rewrites, P5)
   v
Vercel: React frontend + NestJS API (Vercel Functions) -----> Neon PostgreSQL
   |                          |
   | presigned PUT / GET      | S3 API, backend credentials only
   v                          v
Cloudflare R2:   files bucket (private)      backups bucket (private)

Cloudflare Worker (cron every minute, P3)
   |-- reads reminder schedule from R2 (P4)
   |-- calls /internal/jobs/* on the API when a reminder is due
   '-- dispatches the GitHub Actions backup workflow at the backup time

GitHub Actions backup workflow (P2)
   '-- pg_dump from Neon -> backups bucket -> verify -> record in backup_history
       -> Telegram message on failure
```

The backend does not need to be running for scheduled backups, because the workflow connects to Neon directly.

---

## 4. File uploads: direct to R2

### 4.1 Flow (Confirmed direction, details Proposed)

1. The browser checks size (25 MB), extension, and type. This is only a convenience; the backend repeats every check.
2. The browser asks the API for an upload. The API authenticates the user, validates the declared name, size, and content type, and creates an upload record that stores the owner, target entity, declared values, an expiry, and the status `PENDING`.
3. The API returns a presigned PUT URL for a server-generated key `pending/<uuid>`. The expiry is short (proposed: 10 minutes) and the content type is part of the signature.
4. The browser uploads the file directly to R2.
5. The browser calls the API to complete the upload. The API runs the checks in 4.2.
6. On success, the API copies the object to its permanent key, deletes the pending object, and records the file metadata. On failure, it deletes the pending object and marks the upload `REJECTED`.
7. Completion is idempotent, so a retry after a timeout is safe.

### 4.2 Backend validation

| Check | How |
|---|---|
| Ownership | The upload record belongs to the authenticated user, is `PENDING`, and has not expired. |
| Completion | `HeadObject` on the pending key finds the object. |
| Size | The stored size equals the declared size and is at most 25 MB. |
| MIME type | The stored content type equals the declared one and is on the allowed list. |
| Extension | The declared extension is `.pdf`, `.doc`, or `.docx` and matches the detected type. |
| File signature | A ranged read of the first bytes: PDF `%PDF-`; DOC OLE header `D0 CF 11 E0 A1 B1 1A E1`; DOCX ZIP header `PK 03 04`. For DOCX the end of the file is also read to confirm it is a Word package. |
| Checksum | The backend streams the object and computes SHA-256. |

Malware scanning is not part of the current requirements and is not designed here.

### 4.3 What R2 does and does not provide

| Fact | Source status | Consequence |
|---|---|---|
| Presigned PUT works, with a maximum expiry of 7 days. | Documented | Use a short expiry. |
| Presigned URLs work only with the S3 endpoint, not custom domains. | Documented | Browser requests go to `<account>.r2.cloudflarestorage.com`. |
| Presigned POST (form uploads) is not supported. | Documented | R2 cannot enforce a maximum size at upload time. |
| The signature can include `Content-Type`. | Documented | A different type fails with `403`. |
| A signed exact `Content-Length` is not mentioned in the docs. | **Unverified** | Do not rely on it. Check the size after upload and delete oversized objects. |
| `x-amz-checksum-sha256` on a normal PutObject is not listed. | Documented gap | R2 will not verify a SHA-256 hash for us. The backend computes it. |
| The same presigned URL can be reused until it expires. | Documented | Each upload record is single-use, and the `pending/` prefix expires old objects. |
| CORS must allow the app origin, `PUT`, and the headers the client sends. | Documented | Configure it per bucket. PDF reading also needs `GET` and `Range`. |
| Lifecycle rules can expire a prefix after N days. | Documented | Expire `pending/` after 1 day. Removal can take up to 24 hours. |
| `CopyObject`, ranged `GET`, and `HeadObject` are supported. | Documented | Used in 4.1 and 4.2. |
| Copying between two buckets in the same account is not stated. | **Unverified** | Needed for backups (section 5). |

An oversized upload is therefore possible but short-lived: the URL expires within minutes, the object is deleted at completion, and the lifecycle rule removes anything left behind. Within the free allowance, an oversized object up to 5 GiB could briefly count against storage, so the URL expiry is the main control.

### 4.4 Downloads

The API authorizes the request, then returns a short-lived presigned GET URL. How to set the downloaded file name is **Unverified** on R2 and needs a test.

---

## 5. Backups (Proposed)

The retention policy stays as approved: 30 daily and 12 monthly backups. What changes is how files are stored.

### 5.1 Layout

Two private buckets, each with its own API token:

- **Files bucket:** `files/sha256/<hash>` holds user files. Keys are derived from content and never overwritten. Uploads pass through `pending/<uuid>` first.
- **Backups bucket:**
  - `blobs/sha256/<hash>`: a copy of every file referenced by a retained backup.
  - `db/<date>/<type>.dump` and its checksum: the database dump.
  - `manifests/<date>.json`: backup id and type, timestamps, migration version, the dump key and checksum, and the list of files (key, SHA-256, size).

Identical files uploaded twice share one object, with two metadata rows in PostgreSQL.

### 5.2 Rules

- **Immutable keys and deferred deletion.** A file removed in the app is removed from PostgreSQL at once, but its objects are deleted only when no retained manifest references it. This guarantees that any file a retained database dump refers to can still be restored.
- **Retention.** After each backup, manifests and dumps beyond 30 daily and 12 monthly are deleted, then blobs that no retained manifest references. A monthly backup is the first successful daily backup of the month kept longer, so it adds no extra data.
- **Same recovery point.** The dump and manifest are created together, and the manifest lists only files the dump's metadata references.

### 5.3 Database dumps: compression and deduplication

- **Compression.** `pg_dump` in custom format is already compressed. Newer PostgreSQL versions can use zstd. Uploaded PDF and DOCX files are already compressed, so archiving them again saves little.
- **Deduplication.** Compressed dumps from different days share almost no identical blocks, so object-level deduplication does not help. Chunk-based tools could, but add complexity that a database of about 10 MB does not justify.
- **Recommendation.** Compress dumps and do not deduplicate them. Measure real dump sizes after the first month and revisit only if they pass roughly 50 MB.

### 5.4 Execution and verification

The backup runs in a GitHub Actions workflow, because a Vercel Function is limited to 300 seconds and `pg_dump` is not expected to be available in its runtime (**Unverified**).

1. The workflow claims the backup (section 6.5). If today's backup already succeeded or is running, it exits.
2. It dumps the database, uploads the dump, and records the checksum.
3. It copies any new file blobs to the backups bucket, then writes the manifest.
4. It verifies: the dump checksum matches the stored object, the dump is readable with `pg_restore --list`, and every file in the manifest exists in the backups bucket with the expected size.
5. A backup counts as successful only if the database and files are both verified. The result goes into `backup_history`.
6. On failure, the workflow records `FAILED` with an error message and sends a Telegram message.

Optional and also proposed: once a month, restore the latest dump into a temporary PostgreSQL service on the runner and compare row counts. This tests restoring in a separate environment before any real restore.

Credentials live in GitHub secrets: a read-only database role plus write access to `backup_history`, a read-only token for the files bucket, a read-and-write token for the backups bucket, and the Telegram token. The repository should be private. R2 has no write-only token, so a leaked backup token could delete backups; R2 bucket locks are worth investigating (**Unverified**).

### 5.5 Restore

A restore runs on a GitHub runner or a local machine, never in a Vercel Function. It restores the dump into a scratch database, copies the manifest's blobs back to the files bucket, and checks counts before anything replaces live data.

---

## 6. Scheduled notifications and backups

### 6.1 Why not Vercel Cron

On the Hobby plan, each cron job runs at most once a day and may start anywhere in the scheduled hour. That cannot meet a configurable reminder time or a 02:00 backup.

### 6.2 External scheduler candidates (Proposed evaluation)

| Option | Documented | Not documented |
|---|---|---|
| **Cloudflare Worker cron trigger** | Free plan: 5 triggers per account, every minute possible, UTC, 100,000 requests a day, 10 ms CPU per run (waiting on network does not count). Changes can take up to 15 minutes to take effect. | Firing precision and missed-run behavior. |
| **cron-job.org** | Free, up to once a minute, custom headers and body, failure notifications, execution history. | Time zone support, retries, request timeout. |
| **GitHub Actions `schedule`** | Free allowance. | Documented as delayed under high load, and queued jobs may be dropped. Unsuitable as the only trigger. |

Recommendation: a Cloudflare Worker, because the account is already needed for R2 and the Worker can run logic before calling anything. cron-job.org is the simpler fallback, but it cannot decide whether a call is needed, so it would call the API every minute.

### 6.3 The database wake problem

Neon suspends compute after 5 minutes of inactivity and cannot disable this on the free plan.

| Scheduler behavior | Estimated compute use per month |
|---|---|
| Query the database every minute | about 183 CU-hours (limit: 100) |
| Query every 15 minutes | about 65 CU-hours |
| Query hourly | about 17 CU-hours |
| Query only when something is due | about 1 CU-hour |

These assume 0.25 CU and about 5.5 minutes awake per wake. They are estimates, not measurements, and compute can scale above 0.25 CU.

### 6.4 Proposed schedule (P3, P4)

- A Worker runs every minute. It reads `config/schedule.json` from R2 through a Worker binding. This should count as one Class B operation a minute, about 43,200 a month. Verify how binding reads are billed.
- The backend rewrites that object whenever reminder or backup settings change, and again after each backup, so a failed write is repaired.
- **Reminder:** during the minutes after the configured local time (proposed window: 5 minutes), the Worker calls the API job endpoint. The first call sends the Telegram message. Later calls in the window do nothing because of idempotency. A missed minute still triggers within the window.
- **Backup:** at the configured local time, the Worker dispatches the backup workflow through the GitHub API. As a fallback, the workflow has its own `schedule` trigger about 90 minutes later, which exits at once if the backup is done.
- **Catch-up:** the backend checks `backup_history` when the user signs in, since the database is awake then. If the last successful backup is older than a threshold (proposed: 26 hours), it dispatches one catch-up backup. The claim in 6.5 ensures only one runs, never one per missed day.
- Time zones are handled in the Worker with the user's configured zone, so daylight saving changes do not move the local time. The zone itself is **Open**.

### 6.5 Protecting job endpoints

- Job endpoints are not part of the user API and are not shown in public API documentation.
- Each request carries a signature over the method, path, timestamp, and body, made with a shared secret. The backend uses a constant-time comparison and rejects timestamps more than 5 minutes old.
- **Idempotency (P7):** a technical table with a unique key on job type and scheduled time. A job inserts its row first; if the row already exists and succeeded, or is running with an unexpired lease, it does nothing. A lease lets a crashed job be retried. Reminders use the local date as the key, and backups use type and date.
- Secrets are rotatable, and failed signature checks are rate limited.

### 6.6 Failure detection

The Worker has no documented alert on failed runs. Detection therefore relies on the application: the Settings page shows the age of the last successful backup, and the workflow sends a Telegram message on failure. If the Worker stops entirely, the sign-in catch-up in 6.4 still triggers a backup.

---

## 7. Authentication and cookies

### 7.1 Same-origin API proxy (Proposed, P5)

Default `vercel.app` and `pages.dev` addresses make the frontend and API cross-site, which breaks SameSite cookies. Proxying the API under the frontend's address avoids that.

| Fact | Status |
|---|---|
| A rewrite can target an external URL, and the browser address stays unchanged. | Documented |
| Proxied requests time out after 120 seconds. | Documented |
| A request header can be set on proxied requests, so the backend can accept only requests that carry a secret set by Vercel. | Documented |
| `Set-Cookie`, `Cookie`, `Origin`, and `Host` handling through the proxy. | **Unverified** |
| How proxied requests count against Hobby quotas. | **Unverified** |

This approach requires the frontend to be hosted on Vercel. The Cloudflare Pages alternative has not been evaluated. Choosing it would settle the frontend host question. The path and prefix rules for this proxy are proposed in [api-routing.md](api-routing.md).

### 7.2 Cookie and CSRF settings (Proposed)

- Session cookie named `__Host-` prefixed, with `Secure`, `HttpOnly`, `Path=/`, and no `Domain`.
- `SameSite=Lax` or `Strict`, decided in the authentication design.
- CSRF protection on state-changing requests (a token), plus `Origin` and `Sec-Fetch-Site` validation.
- The session store, lifetime, and rotation are part of the authentication design and are not decided here.

### 7.3 Deployed-environment test plan

Test on the deployed environment, not only locally, on desktop and on a phone browser:

- Password login, TOTP verification, and recovery-code login.
- Logout clears the cookie and invalidates the session on the server.
- Session expiry and re-login.
- The three-failure lockout survives a redeploy and a cold start.
- A state-changing request without a CSRF token is rejected, and so is one with a wrong `Origin`.
- The backend's direct address rejects requests that lack the proxy secret.
- Cookie flags as seen in the browser, and login time after a cold start (Vercel plus Neon wake).

---

## 8. R2 cost controls

- **Visibility (Proposed).** Settings shows stored bytes from PostgreSQL metadata and backup size from `backup_history`. The backup workflow also sums the bucket sizes and warns by Telegram at 70% and 90% of 10 GB.
- **Alerts.** Whether Cloudflare offers usage or billing alerts for R2 was not found in the R2 documentation (**Unverified**). Until confirmed, the Telegram check above is the safeguard.
- **Limits (P6, needs approval).** The app refuses new uploads when total stored data passes a threshold (proposed: 80% of the free allowance), until the Product Owner approves otherwise.
- **Separation.** Two buckets, two tokens, no public access.
- **No automatic upgrades.** Enabling R2 requires completing a checkout flow for an R2 subscription, according to Cloudflare's setup page. Do this only after Product Owner approval. Usage above the free allowance is billed at published rates (for example $0.015 per GB-month of storage), and no spending cap was found in the documentation.

---

## 9. Free-tier feasibility assessment

### 9.1 Assumptions

These are estimates for one user. Replace them with measurements as soon as real data exists.

| Item | Light | Medium | Heavy |
|---|---|---|---|
| User files (F) | 0.2 GB | 1 GB | 3 GB |
| Compressed database dump (D) | 10 MB | 10 MB | 30 MB |

All scenarios assume 42 retained backups (30 daily plus 12 monthly), 10% of files deleted or replaced during the retention period, and manifests totalling about 30 MB.

### 9.2 R2 storage against the 10 GB allowance

| Design | Formula | Light | Medium | Heavy |
|---|---|---|---|---|
| Current: full file archive in every backup | F + 42 × (F + D) | 9.0 GB | 43.4 GB | 130.3 GB |
| Proposed: manifest plus single file copies | F + 1.1 × F + 42 × D + manifests | 0.9 GB | 2.6 GB | 7.6 GB |

- The current design fits only the light scenario, at 90%. Above 10 GB, the published rate would add about $0.50 a month in the medium scenario and about $1.80 in the heavy one. These are small amounts but not $0.
- The proposed design stays within the allowance up to about 4.5 GB of user files.
- Replacing the whole archive format needs approval (P1). Retention is untouched.

### 9.3 Other quotas

| Service and limit | Estimated use | Verdict |
|---|---|---|
| R2 Class A (1M a month) | about 1,000: uploads, copies, backup writes, listings | Well within |
| R2 Class B (10M a month) | about 45,000 schedule reads plus uploads, checks, and verification | Well within |
| Neon compute (100 CU-hours) | about 10 normal use plus about 1 each for backup and reminder wakes, if the database is never polled | Within, if never polled (section 6.3) |
| Neon storage (1 GB) | tens of MB of text | Well within |
| Neon transfer (5 GB a month) | a daily dump reads the whole database: about 1.5 GB at 50 MB, and over 5 GB above about 150 MB | Within while the database stays under about 100 MB |
| Vercel invocations (1M) | about 10,000 for interactive use | Well within, because the scheduler avoids calling Vercel every minute |
| Vercel Active CPU (4 hours) | under 1 hour for interactive use and job calls | Within |
| Vercel logs (1 hour) | | Do not rely on logs: audit events, backup status, and job results must be in the database |
| Cloudflare Worker (100,000 requests a day) | 1,440 a day | Well within |
| GitHub Actions (about 2,000 Linux minutes for a private repository) | about 100 to 250 minutes of backups plus CI | Within |

### 9.4 Verdict

- **Feasible at $0:** the personal scale described in the SRS, with direct uploads, single-copy file backups, an external scheduler, and no database polling.
- **Not feasible as originally framed:** a 25 MB upload through Vercel, a full file archive in every backup beyond about 220 MB of files, Vercel Cron for exact-time jobs, and per-minute database checks.
- **Not guaranteed:** availability. Neon wakes on first use, so the first request after idle is slower, and a quota overrun can pause a service for up to 30 days.

---

## 10. Unresolved limitations

1. **Vercel Hobby terms.** Use is described as personal and non-commercial by secondary sources. The Terms of Service were not checked directly.
2. **NestJS on Vercel.** Zero-configuration deployment is documented, but NestJS 12 with ESM, Prisma 7, and Argon2 has not been trial-deployed. A trial deployment is required before relying on it.
3. **Proxy behavior.** Cookie, `Origin`, and `Host` pass-through and quota accounting for rewrites are undocumented. P5 also decides the frontend host.
4. **R2 gaps.** No SHA-256 verification at upload, no documented exact-length enforcement, no write-only tokens, cross-bucket copy not stated, and alerts or spending caps not found.
5. **Scheduler precision.** Neither Cloudflare nor cron-job.org documents how closely a run follows its scheduled time. GitHub's dispatch start latency and the fine-grained token permission it needs are also not documented. Measure all three in a trial.
6. **Time zone.** The time zone for the 02:00 backup and the daily reminder is not specified.
7. **Neon measurements.** Compute scaling above 0.25 CU and real dump sizes must be measured.
8. **Single points of failure.** A silent Worker failure is covered only by the sign-in catch-up and the backup age shown in Settings.
9. **Deleted files persist in backups** for up to 12 months under P1, as they do under any backup retention.
10. **Provider terms can change.** Free-plan quotas, eligibility, and behavior must be checked again before launch.
