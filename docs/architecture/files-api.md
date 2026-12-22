# Files API (Phase 4): contract

Status: binding for Phase 4, 19 December 2026. It implements the upload design in [infrastructure-design.md](infrastructure-design.md) section 4 and the file rules in the SRS ("File Storage", 3.6, addendum 4). Where this document is more specific, it wins.

## 1. Decisions

| Decision | Source |
|---|---|
| PDF, DOC and DOCX only, at most 25 MB (26 214 400 bytes) per file. | SRS, confirmed |
| Files go from the browser directly to storage with presigned URLs; the backend never receives file bytes from the browser. | SRS addendum 4, confirmed (Vercel's 4.5 MB body limit) |
| Deleting a note or resource that still has files is refused with 409. Files are deleted one by one first. | Product Owner, 2026-12-19 |
| New uploads are refused once stored files would pass 8 GB (80% of R2's free 10 GB). | Product Owner, 2026-12-19 (P6) |
| Local development and tests use Garage (S3-compatible, Docker). R2 is connected at deployment. | Product Owner, 2026-12-19 |
| Object keys are `pending/<uploadId>` and `files/<fileId>.<ext>`, one object per file row, never reused. | Technical (section 2) |
| The upload URL signs Content-Type **and Content-Length**: storage refuses a body of any other size, so the quota counts real bytes. | Technical, after review (2026-12-19) |
| Every storage call has a time limit (head and delete 15 s, copy 30 s, read 60 s, at most 2 attempts). A claim counts as abandoned after 5 minutes, well above that budget. | Technical, after review |

### Differences from infrastructure-design.md

- **No content-addressed keys** (`files/sha256/<hash>` in 5.1). Each file row owns exactly one object, so deleting a file can never delete an object another row still uses, and no reference counting is needed. The backup design (P1, Phase 9) can still store blobs by SHA-256 in the backups bucket, because every file row records its SHA-256.
- **Download names.** R2 does not document `response-content-disposition`. The copy step therefore stores `Content-Disposition` as object metadata (documented for CopyObject), and download URLs request it as well, which works on S3 and Garage.

## 2. Storage layout and the consistency rule

```text
pending/<uploadId>          the browser's upload, before checks (expires after 1 day by lifecycle rule)
files/<fileId>.<ext>        a checked file; fileId = uploadId; ext = pdf | doc | docx
```

**Rule:** every object the app creates is, at every moment, either (a) referenced by a `note_files`/`resource_files` row, (b) the `pending_key` of a `file_uploads` row in `PENDING` or `VERIFYING`, (c) the `files/<id>.<ext>` key of such a **live** upload (a complete may still record it), or (d) queued in `storage_deletions`. A row stops referencing an object only in the same transaction that queues the object for deletion.

- **An upload that ends without `COMPLETED`** (cancel, expiry, rejection, parent deletion) queues **both** its pending key and its `files/` key. The `files/` copy may exist even though no request recorded it: a request can crash after the copy, or storage can make the copy and still answer with an error.
- **The guard** (section 6) deletes a key only when one database snapshot shows it is not alive: no file row has it, and for a `files/` key no `PENDING`/`VERIFYING` upload has that id. This state is final: ended uploads never come back, and a file row is only created from a live upload. So the guard cannot race with a complete.
- **A replayed PUT** can re-create `pending/<id>` while its URL is still valid (10 minutes). The worker therefore deletes a pending key a second time after the URL has expired. The bucket's lifecycle rule on `pending/` (1 day) is a required backstop.

The database enforces the key shapes (migration `20261219100000_file_uploads_storage_deletions`): `pending_key = 'pending/' || id`, `file_path = 'files/' || storage_name`, `storage_name = id || '.pdf|.doc|.docx'`, and `storage_deletions.object_key` must match one of the two shapes. The deletion worker can therefore never delete anything else.

## 3. Endpoints

Every route exists twice, with `{parent}` = `notes` or `resources` and `:parentId` the note's or resource's id. All routes need a session; writes need the CSRF token and a same-origin `Origin` (global AuthGuard). Responses use the common error shape: `{ statusCode, code, message, errors?, requestId }`.

| Method and path | Purpose |
|---|---|
| `GET /api/{parent}/:parentId/files` | List the files |
| `POST /api/{parent}/:parentId/files/uploads` | Start an upload: get a presigned PUT URL |
| `POST /api/{parent}/:parentId/files/uploads/:uploadId/complete` | Check the uploaded object and record the file |
| `DELETE /api/{parent}/:parentId/files/uploads/:uploadId` | Cancel an unfinished upload |
| `GET /api/{parent}/:parentId/files/:fileId/download?disposition=attachment\|inline` | 302 redirect to a presigned GET URL |
| `DELETE /api/{parent}/:parentId/files/:fileId` | Delete a file |

### 3.1 Types

```ts
type FileKind = 'pdf' | 'doc' | 'docx'

interface FileItem {
  id: string               // uuid; equals the upload id
  fileName: string         // original name, normalized (section 5)
  kind: FileKind
  mimeType: string         // the canonical type for the kind
  fileSize: number         // bytes
  checksum: string         // lowercase hex SHA-256, computed by the backend
  uploadedAt: string       // ISO 8601
}

// POST .../files/uploads, body (strict: no other keys)
interface StartUploadBody {
  fileName: string         // at most 1024 characters as sent; 1–255 after normalizing (section 5)
  fileSize: number         // integer, 1 .. 26214400; the PUT body must be exactly this size
  contentType: string      // must be the canonical type for the extension (table below)
}

// 201 answer
interface UploadTicket {
  uploadId: string
  upload: {
    url: string            // presigned PUT URL on the storage host, not on /api
    method: 'PUT'
    headers: Record<string, string>  // send exactly these (Content-Type). Content-Length is signed too;
                                     // the browser sets it from the body and scripts must not set it
  }
  urlExpiresAt: string     // ISO; the PUT must start before this (10 minutes)
  completeBy: string       // ISO; complete must be called before this (1 hour)
}
```

| Extension (case-insensitive) | Canonical `contentType` / `mimeType` | `kind` | Opens inline |
|---|---|---|---|
| `.pdf` | `application/pdf` | pdf | yes |
| `.doc` | `application/msword` | doc | no |
| `.docx` | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` | docx | no |

The browser derives `contentType` from the extension with this table and does not use `File.type`, which varies between systems.

### 3.2 List: `GET .../files`

`200 FileItem[]`, oldest first (`uploadedAt`, then `id`). `404` if the parent does not exist. It does not call storage, so it works when storage is not configured.

### 3.3 Start an upload: `POST .../files/uploads`

1. Validate the body. Then `normalizeFileName(fileName)` → kind, and `contentType` must equal the kind's canonical type.
2. Storage must be configured.
3. One transaction:
   - Take `pg_advisory_xact_lock` on a fixed key, so two starts cannot both pass the quota.
   - Check that the parent exists.
   - Compute usage = sum of `file_size` in `note_files` and `resource_files`, plus `declared_size` of uploads in `PENDING`/`VERIFYING` whose `expires_at > now()`. If usage + `fileSize` > 8 000 000 000, refuse.
   - Insert the `file_uploads` row with `id = randomUUID()`, `pending_key = pending/<id>`, `expires_at = now + 1 hour`.
   - Presign the PUT (10 minutes, Content-Type and Content-Length = `fileSize` signed). Presigning is a local computation, and if it throws, the transaction rolls back.
4. `201 UploadTicket`.

| Status | `code` | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | body shape (Zod) |
| 400 | `FILE_NAME_INVALID` | `normalizeFileName` refused; message = its reason |
| 400 | `FILE_TYPE_NOT_ALLOWED` | extension not pdf/doc/docx, or `contentType` does not match the extension |
| 404 | `NOT_FOUND` | parent does not exist |
| 409 | `STORAGE_QUOTA_EXCEEDED` | message: `File storage is almost full (8 GB limit). Delete files you no longer need.` |
| 503 | `STORAGE_NOT_CONFIGURED` | STORAGE_* not set |

### 3.4 Complete: `POST .../files/uploads/:uploadId/complete`

No body. **Idempotent:** calling it again after success returns the same file. Steps:

1. Find the upload by id **and** parent (`note_id`/`resource_id` equals `:parentId`); else `404`.
2. By status:
   - `COMPLETED` → `200 FileItem`.
   - `REJECTED` → `422 FILE_REJECTED`, with the stored reason.
   - `CANCELLED` → `409 UPLOAD_CANCELLED`.
   - `EXPIRED`, or `PENDING` past `expires_at` → mark `EXPIRED`, queue the pending key (`UPLOAD_EXPIRED`), `410 UPLOAD_EXPIRED`.
3. **Claim** without a long transaction: `UPDATE file_uploads SET status='VERIFYING', claimed_at=now() WHERE id=$1 AND expires_at > now() AND (status='PENDING' OR (status='VERIFYING' AND claimed_at < now() - 5 minutes)) RETURNING *`. If no row comes back, re-read it and answer as in step 2; a fresh `VERIFYING` gets `409 UPLOAD_IN_PROGRESS`.
4. `head(pending_key)`: if missing, **release** the claim (back to `PENDING`, `claimed_at = NULL`) and answer `409 UPLOAD_NOT_RECEIVED`.
5. **Reject** when `size ≠ declared_size`, `size > 25 MB` or `contentType ≠ mime_type`.
6. `read(pending_key, { ifMatch: head.etag, maxBytes: 25 MB })`. If null: release, `409 UPLOAD_NOT_RECEIVED`. If `ObjectChangedError`: release, `409 UPLOAD_CHANGED`. Reject when the byte count ≠ `head.size`.
7. `checkFileContent(kind, bytes)`: if it fails, reject with its reason.
8. `checksum = sha256(bytes)` as lowercase hex.
9. `copy(pending_key → files/<id>.<ext>, { ifMatch: head.etag, contentType: mime_type, contentDisposition: contentDisposition(pdf ? 'inline' : 'attachment', file_name) })`. If `ObjectChangedError`: release, `409 UPLOAD_CHANGED`.
10. One transaction:
    - Lock the parent row (`SELECT ... FOR UPDATE`), then the upload row (`FOR UPDATE`).
    - If the upload row is gone (the parent was deleted meanwhile, CASCADE): go to step 12.
    - If it is already `COMPLETED` (another request finished first): answer `200` with that file.
    - If it was ended meanwhile (`CANCELLED`, `EXPIRED`, `REJECTED`): go to step 12, then answer with that state's error.
    - If the claim is **no longer this request's own** (another request took over a stale claim: `VERIFYING` with another `claimed_at`, or `PENDING` after that request released it): touch nothing and answer `409 UPLOAD_IN_PROGRESS` (`VERIFYING`) or `409 UPLOAD_CHANGED` (`PENDING`). Only the claim owner may record the file, so the row's checksum always belongs to the copy that request checked.
    - Otherwise: insert the file row (`id` = upload id, `storage_name`, `file_path`, `checksum`, `file_size`, `mime_type`, `file_name`); set the upload to `COMPLETED` (`completed_at = now()`, `claimed_at = NULL`); queue the pending key (`UPLOAD_COMPLETED`); record activity `FILE_UPLOADED`.
11. After commit: process the queued pending key (best effort, section 6). Answer `201 FileItem`.
12. **Orphan path** (parent gone, or the upload ended meanwhile): queue `files/<id>.<ext>` (`ORPHANED_COPY`), and the pending key too when the parent is gone, then process them. The guard decides whether they may really be deleted. Answer `404 NOT_FOUND` if the parent is gone, otherwise the ended state's error.

**If the step 10 transaction fails** (a database error or timeout): release the claim and queue nothing, because the upload is still live and its `files/` key is queued when it ends. A transaction timeout or write conflict (Prisma `P2028`, `P2034`) answers `409 UPLOAD_IN_PROGRESS`; other errors answer 500.

**Reject** (steps 5–7) means, in one transaction: set `REJECTED` with `rejection_reason` and `claimed_at = NULL`, and queue the pending key (`UPLOAD_REJECTED`). Then process the deletion and answer `422 FILE_REJECTED` with the reason as `message`.

**Storage errors** (`StorageUnavailableError`) in any step: release the claim and answer `503 STORAGE_UNAVAILABLE` ("File storage is not reachable. Try again in a moment."). The server log gets the failed operation, the error name and the HTTP status, never the error message, which can contain URLs. A missing bucket is a storage error (503), not "upload not received". `StorageNotConfiguredError` gives `503 STORAGE_NOT_CONFIGURED`.

| Status | `code` | Meaning for the UI |
|---|---|---|
| 201 / 200 | | Done (200 = it was already done) |
| 404 | `NOT_FOUND` | Upload or parent not found |
| 409 | `UPLOAD_NOT_RECEIVED` | The PUT did not arrive; can retry the PUT if the URL is still valid |
| 409 | `UPLOAD_CHANGED` | The object changed while it was being checked; call complete again |
| 409 | `UPLOAD_IN_PROGRESS` | Another complete is running; try again shortly |
| 409 | `UPLOAD_CANCELLED` | It was cancelled |
| 410 | `UPLOAD_EXPIRED` | Too late; start again |
| 422 | `FILE_REJECTED` | The file failed a check; `message` says which |
| 503 | `STORAGE_UNAVAILABLE` / `STORAGE_NOT_CONFIGURED` | Try later / not set up |

### 3.5 Cancel: `DELETE .../files/uploads/:uploadId`

| Upload status | Result |
|---|---|
| `PENDING`, or `VERIFYING` with a stale claim | `CANCELLED`; pending key (`UPLOAD_CANCELLED`) and `files/` key (`ORPHANED_COPY`) queued; `204` |
| `CANCELLED`, `EXPIRED`, `REJECTED` | `204` (idempotent) |
| `VERIFYING` with a fresh claim | `409 UPLOAD_IN_PROGRESS` |
| `COMPLETED` | `409 CONFLICT`, "The upload is complete; delete the file instead" |
| Not found for this parent | `404` |

### 3.6 Download: `GET .../files/:fileId/download?disposition=attachment|inline`

- `disposition` is optional and defaults to `attachment`. `inline` is honoured only for PDF; other kinds always get `attachment`. Any other value gives `400`.
- Answer `302 Found` with `Location` = `presignDownload('files/...', { expiresInSeconds: 300, contentDisposition: contentDisposition(type, fileName) })`, plus `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
- `404` if the file does not belong to this parent. `503` codes as above.
- A plain `<a href>` works because the session cookie is sent on same-origin navigation. The presigned URL is a bearer token valid for 5 minutes.

### 3.7 Delete a file: `DELETE .../files/:fileId`

One transaction: lock the parent row `FOR UPDATE`; find the file by id and parent (`404` otherwise); delete the row; queue `file_path` (`FILE_DELETED`); record activity `FILE_DELETED`. After commit, process that deletion (best effort). Answer `204`, **even if storage could not be reached**: the outbox retries. This does not need storage to be configured.

### 3.8 Changes to existing endpoints

- `DELETE /api/notes/:id` and `DELETE /api/resources/:id` keep refusing with `409` while files exist (message unchanged). Inside the same transaction, before deleting, they lock the parent's `PENDING`/`VERIFYING` upload rows (`FOR UPDATE`, ordered by id) and queue their pending keys (`PARENT_DELETED`) and `files/` keys (`ORPHANED_COPY`). The CASCADE then removes the upload rows. Lock order everywhere: parent, then upload rows, then outbox keys (inserted sorted). A different order let a parent delete and the expiry sweep deadlock. After commit they process those deletions (best effort).
- `fileCount` in note and resource answers already counts files and needs no change.

## 4. Upload states

```text
PENDING --complete--> VERIFYING --ok--> COMPLETED
   |  ^                   |
   |  '---release---------+ (not received / changed / storage down)
   |                      '--check failed--> REJECTED
   |--cancel--> CANCELLED
   '--past expires_at (complete or sweep)--> EXPIRED
```

## 5. File names and content checks

Implemented in `backend/src/files/validation/` (the doc comments there are the detailed rules):

- `normalizeFileName(input)`:
  - Applies NFC, then trims.
  - Allows 1–255 characters (code points) and no control, bidirectional-control or line/paragraph-separator (U+2028, U+2029) characters.
  - Refuses `/` and `\`.
  - The extension must be pdf, doc or docx (case-insensitive), and the name before it must not be empty.
- `contentDisposition(type, fileName)`: RFC 6266, with an ASCII `filename` fallback and an RFC 8187 `filename*`.
- `checkFileContent(kind, bytes)`:
  - **PDF:** `%PDF-<digit>` in the first 1024 bytes and `%%EOF` in the last 1024.
    - This is a signature check, deliberately. It is as tolerant as Acrobat.
    - It is safe because PDFs are served from the storage host (not the app's origin) with `Content-Type: application/pdf`.
  - **DOC:** an OLE2 compound file. The root's directory tree has a `WordDocument` stream that starts with the Word magic number (`0xA5EC`, or `0xA5DC` for Word 95). The root must not have a `Macros` or `_VBA_PROJECT_CUR` storage.
  - **DOCX:** a ZIP whose central directory has `[Content_Types].xml` and `word/document.xml`, and no `vbaProject.bin` or `vbaData.xml` in any folder. Names are compared case-insensitively, with `\` read as `/`. ZIP64 is refused.
  - Every read is bounds-checked, and every loop has a fixed limit.

Malware scanning is not part of the requirements.

## 6. Managed deletion (outbox)

`storage_deletions` rows are processed by a `StorageDeletionService`:

- **Immediately** after the transaction that queued them: try the keys just queued. Any error leaves the row for the retry, and the API answer does not fail because of it.
- **Sweep** (`sweep({ limit: 10 })`), run at most once a minute per process. It is triggered by `POST .../files/uploads` and `GET .../files`, and is callable directly (Phase 9 will add a scheduled job endpoint). It does two things:
  1. **Expire:** uploads in `PENDING`, or `VERIFYING` with a stale claim, past `expires_at` become `EXPIRED`, and their pending keys (`UPLOAD_EXPIRED`) and `files/` keys (`ORPHANED_COPY`) are queued.
  2. **Delete due rows** (`next_attempt_at <= now()`), oldest first, using a lease instead of a long transaction:
     - `UPDATE ... SET next_attempt_at = now() + 5 minutes WHERE object_key IN (SELECT ... FOR UPDATE SKIP LOCKED LIMIT n) RETURNING *`.
     - For each row: **guard**, in one SQL statement (one snapshot). The key is alive if any of these hold:
       - a `note_files`/`resource_files` row references it;
       - a `PENDING`/`VERIFYING` upload has it as `pending_key`;
       - for `files/<id>.<ext>`, the upload `<id>` is `PENDING`/`VERIFYING`.

       If the key is alive, delete the outbox row without touching storage. If the upload is still live, its key is queued again when the upload ends.
     - Otherwise call `storage.delete(key)`.
       - For a `pending/` key whose upload URL may still be valid (`created_at` + 10 minutes + 1 minute of margin), keep the row and move `next_attempt_at` to that moment, so a replayed PUT is removed too.
       - Otherwise delete the outbox row.
     - On error: `attempts + 1`, `last_error` (error name and our message only, at most 500 characters, never credentials), and `next_attempt_at = now() + min(2^attempts minutes, 24 hours)`.
- When storage is not configured, nothing is processed and rows wait.

## 7. Activity log

| Action | entityType | entityId | description |
|---|---|---|---|
| `FILE_UPLOADED` | `note_file` / `resource_file` | file id | `Uploaded "<fileName>" to note "<title>"` (or resource) |
| `FILE_DELETED` | same | file id | `Deleted "<fileName>" from note "<title>"` |

Metadata: `{ parentId, kind, fileSize }`. Never file contents.

## 8. Frontend behaviour

- **Where:** a "Files" section in the expanded note (`NoteItem`) and resource (`ResourceItem`), as one shared component used for both parents.
- **List:** each file shows its name, kind label (PDF/DOC/DOCX), human-readable size and upload date. Actions:
  - **Open** (PDF only): a new tab, `?disposition=inline`, `rel="noopener noreferrer"`.
  - **Download**: `?disposition=attachment`, also in a new tab, so that an error answer never replaces the app.
  - **Delete**: two-step confirmation, as `DeleteControl` does.
- **Attach:**
  - A file input with `accept=".pdf,.doc,.docx"` and the three MIME types. One upload at a time; the button is disabled while one runs.
  - **Checks before any request:** extension, size 1 byte–25 MB, name length (code points after NFC and trim, as on the server). Each has a clear message.
  - Steps: start (RTK mutation) → **PUT with XMLHttpRequest** (for progress):
    - Use exactly `upload.method`, `upload.url` and `upload.headers`, with `withCredentials = false` and no other headers (no CSRF token, no cookies to storage).
    - Show a progress bar (`role="progressbar"`, `aria-valuenow`), with status text in a polite live region.
    - The **Cancel** button aborts the XHR and calls the cancel endpoint.
  - Then complete (RTK mutation), refresh the list, and move focus to the new file.
  - **Complete is retried**, because it is idempotent:
    - Its timeout is 90 s.
    - On a network error, a timeout, a 5xx, `UPLOAD_IN_PROGRESS` or `UPLOAD_CHANGED`, it is retried up to 3 times (after 1, 3 and 6 s).
    - If it still fails, the client cancels as a best effort, refreshes the list (the file may have been recorded after all) and says: "We could not confirm the upload. If the file does not appear in the list, attach it again."
- **Messages by `code`:**
  - `STORAGE_QUOTA_EXCEEDED`, `FILE_REJECTED`, `FILE_NAME_INVALID` and `FILE_TYPE_NOT_ALLOWED`: show the server message.
  - `UPLOAD_EXPIRED`: "The upload took too long. Try again."
  - `STORAGE_UNAVAILABLE` and `STORAGE_NOT_CONFIGURED`: "File storage is not available right now."
  - A failed PUT (network, CORS, 403): "The upload failed. Check your connection and try again."
- **Cache tags:**
  - `File` with id `notes:<id>` or `resources:<id>` is provided by the list.
  - Complete and delete invalidate it, the parent's `Note`/`Resource` tag (`fileCount`) and its LIST.
  - On a 404, follow `tagsAfterWrite`.
- **Parent deletion:** while `fileCount > 0`, the parent's Delete action explains "Delete its files first". The server's 409 message is still shown if it happens.
- **Layout:** works at 360 px width; keyboard and screen-reader friendly.

## 9. Tests (required)

- **BE-A:**
  - Unit tests for the three validation functions with crafted fixtures (valid and broken PDF, CFB with and without `WordDocument`, cyclic sector chains, ZIP with and without the needed entries, macros, ZIP64, bad offsets) and a no-throw fuzz test.
  - `test/storage/*.storage-spec.ts` against Garage (`npm run test:storage`, bucket name must end in `-test`) for every `S3ObjectStorage` method, including the signed Content-Type, If-Match, copy metadata, the download disposition, Range and CORS.
- **BE-B:** `test/db/files.db-spec.ts` with `FakeObjectStorage` covering every row of the tables above for both parents, the outbox (immediate, retry and backoff, guard, lease), the expiry sweep, parent deletion, quota (including pending uploads), activity rows and concurrency (two completes, stale claim takeover, parent deleted during verification). Also e2e: 401 without a session, and 403 without CSRF or with a foreign Origin.
- **Review scenarios (added 2026-12-19):**
  - In db tests:
    - a crash after the copy, then cancel or expiry;
    - storage making the copy and still answering with an error;
    - a takeover of a stale claim while the first request is still running (the checksum must match the stored object);
    - the guard while an upload is live;
    - a replayed PUT.
  - In storage tests:
    - a storage server that never answers (time limits);
    - a missing bucket;
    - the signed Content-Length (another size gives 403).
- **FE-4:** component tests with fake fetch and a fake XMLHttpRequest: happy path with progress, client-side refusals, cancel, every error code above, cache refresh (`fileCount`, list), open/download links, delete, and the parent-delete hint.

## 10. Open items

- **R2-specific behaviour** (Phase 10, on the deployed bucket). Verify:
  - `response-content-disposition`;
  - the signed Content-Length on presigned PUTs;
  - CORS rules;
  - the lifecycle rule on `pending/`, which is required and a deployment gate;
  - API token scope (object read and write on the files bucket only).
- **A scheduled sweep** (Phase 9 job endpoint). Until then, sweeps run on file requests. On serverless, a background sweep can be frozen together with the function, so the job must not depend on it.
- **Housekeeping** (Phase 9):
  - Purge old ended `file_uploads` rows, because the table only grows.
  - Add a reconciliation job that compares the `files/` objects with the file rows. It covers the rare remaining leak: a request that dies while its copy is still in flight during a parent deletion.
- **Accepted residuals** (from the review):
  - The download GET has no `Sec-Fetch-Site` check. A cross-site link can only start a download for a logged-in user (Lax cookie, no state change).
  - A request whose stale claim was taken over can still land its copy after the new owner finished. This happens only if the owner's own browser re-sends the PUT within the URL's 10 minutes, and the stored object is still a checked file.
