# Learning OS — Learning Sessions contract (Phase 5)

Study timer, manual sessions and session history (SRS 4.2, 4.3, 4.5, the Active Timer
addendum and §17 "duration without pauses"). The backend and the frontend are built against
this document; change the code and this document together. If an implementation finds the
contract wrong, it follows it as written and reports the problem instead of deviating.

General rules are those of [core-api.md](core-api.md): routes under `/api`, the global
AuthGuard (session cookie; `X-CSRF-Token` and an allowed Origin on writes; never `@Public()`),
camelCase JSON, ISO-8601 timestamps, UUID ids, `null` for empty optional values, the error body
`{ statusCode, code, message, errors?, requestId }`, `z.strictObject` for every body and query,
and `z.uuid()` for path ids.

## 1. Product decisions (Product Owner, 2026-12-22)

| # | Decision |
|---|---|
| D1 | A timer bar sits at the top of every page: Start, Pause/Resume, Stop and the live time. A `/sessions` page holds the history and manual logging; the bar links to it. Each direction page has a "Start session" button. The sidebar does not change. |
| D2 | Sessions never overlap in time. The database refuses it (exclusion constraint), and the API returns 409 `SESSION_OVERLAP`, so Analytics never counts time twice. |
| D3 | A forgotten timer is fixed with **Stop at an earlier time** (`endedAt`). For a finished session, title, notes, direction and topic can be edited. A TIMER session's times cannot; a wrong one is deleted and logged by hand. |
| D4 | Only one open session at a time (SRS addendum). No separate `active_timer` table: the open session is the row with `ended_at IS NULL`. |
| D5 | Deleting a topic keeps its sessions and detaches the topic (`topic_id` becomes NULL), the same rule the SRS gives Review Items. A direction that has sessions is not deleted (409). |

## 2. Data model (migration `20261222100000_learning_sessions`, already written)

`learning_sessions`: `id`, `direction_id` (NOT NULL, FK RESTRICT), `topic_id` (NULL; composite
FK `(topic_id, direction_id) -> topics(id, direction_id)`, RESTRICT, so the topic always belongs
to the session's direction), `session_type` (`TIMER | MANUAL`), `title` VARCHAR(200) NULL,
`started_at`, `ended_at` NULL, `duration_seconds` BIGINT NULL, `notes` TEXT NULL, `created_at`,
`updated_at`.

`learning_session_pauses`: `id`, `session_id` (FK CASCADE), `paused_at`, `resumed_at` NULL.

Hand-written (checked by `prisma/verify-hand-written-constraints.sql`):

| Name | Rule |
|---|---|
| `learning_sessions_one_open_key` | unique partial index: at most one row with `ended_at IS NULL` |
| `learning_sessions_no_overlap_excl` | `EXCLUDE USING gist (tstzrange(started_at, COALESCE(ended_at, 'infinity'), '[)') WITH &&)`. An open session covers `[started_at, ∞)`; touching ends (one ends at 10:00, the next starts at 10:00) are allowed |
| `learning_sessions_ended_after_started_check` | `ended_at >= started_at` |
| `learning_sessions_duration_check` | `ended_at` and `duration_seconds` are both NULL or both set; `0 <= duration_seconds <= seconds(ended_at - started_at)` |
| `learning_sessions_manual_shape_check` | MANUAL: ended, `duration_seconds > 0` and exactly `ended_at - started_at` |
| `learning_session_pauses_resumed_after_paused_check` | `resumed_at >= paused_at` |
| `learning_session_pauses_one_open_key` | unique partial index: one open pause (`resumed_at IS NULL`) per session |

Not in the database, so the service guarantees it (and DB tests prove it): pauses of a session
do not overlap each other and lie inside `[started_at, ended_at]`; MANUAL sessions have no
pauses.

PostgreSQL error to API mapping: unique violation on `learning_sessions_one_open_key`
→ 409 `SESSION_ALREADY_ACTIVE`; exclusion violation (SQLSTATE `23P01`) on
`learning_sessions_no_overlap_excl` → 409 `SESSION_OVERLAP`. Find out how Prisma 7 with the
pg driver adapter surfaces `23P01` (known error code or `DriverAdapterError` with the original
code) and cover the mapping with a DB test.

## 3. Time and duration rules

- **One clock.** Every "now" in the service comes from one injectable clock
  (`SESSION_CLOCK` token, `{ now(): Date }`, default `new Date()`), so DB tests can set the
  time. The service writes `started_at`, `paused_at`, `resumed_at` and `ended_at` itself; it
  never relies on column defaults for them.
- **State** is derived, never stored: `COMPLETED` when `endedAt` is set; otherwise `PAUSED`
  when an open pause exists; otherwise `RUNNING`.
- **Active duration** = `(endedAt − startedAt) − Σ pauses`, each pause clipped to
  `[startedAt, endedAt]`, in milliseconds, then `Math.floor(ms / 1000)` seconds. One pure
  function on the backend (`active-duration.ts`, unit-tested) computes it at Stop. The
  frontend has its own pure function for the live display.
- **Stop with an earlier time** (D3): `endedAt` must satisfy `startedAt <= endedAt <= now`.
  Pauses that start at or after `endedAt` are deleted; a pause that is open or still running at
  `endedAt` is closed at `endedAt`. So "I actually stopped at 19:30" discards everything after
  19:30.
- **Manual sessions:** the client sends `startedAt` and `durationMinutes` (1..1440). The server
  sets `endedAt = startedAt + durationMinutes × 60 s` and
  `durationSeconds = durationMinutes × 60`. `endedAt` must be `<= now`.
- Times are stored and returned as instants (UTC ISO strings). The browser shows them in the
  local time zone and turns local dates into instants for filters. The week starts on Monday
  (SRS 4.1).
- No auto-stop. A session left running keeps counting (SRS 4.5); the UI warns after 12 hours.

## 4. Shapes

```ts
type LearningSessionType = 'TIMER' | 'MANUAL'
type LearningSessionState = 'RUNNING' | 'PAUSED' | 'COMPLETED'

interface SessionPause { pausedAt: string; resumedAt: string | null }

interface LearningSession {
  id: string
  type: LearningSessionType
  state: LearningSessionState
  direction: DirectionRef          // { id, name, slug, color } from core-api.md
  topic: TopicRef | null           // { id, name, directionId }
  title: string | null
  notes: string | null
  startedAt: string
  endedAt: string | null
  durationSeconds: number | null   // active seconds; null while open
  pauses: SessionPause[]           // ordered by pausedAt ASC; [] for MANUAL
  createdAt: string
  updatedAt: string
}

interface ActiveSessionResponse {
  session: LearningSession | null  // the open session (RUNNING or PAUSED), if any
  serverTime: string               // the clock's now, so the browser can correct its own clock
}

interface SessionPage extends Page<LearningSession> {
  totalSeconds: number             // SUM(durationSeconds) over ALL rows matching the filter, not just this page
}
```

`durationSeconds` is BIGINT in the database; the mapper converts it with `Number()` (safe far
below 2^53).

## 5. Input rules

- `directionId`: uuid. `topicId`: uuid or null; when set it must belong to `directionId`.
- `title`: trimmed, max 200; `""` → null. `notes`: trimmed, max 5000; `""` → null.
- Instants (`endedAt`, `startedAt`, `from`, `to`): ISO-8601 with an offset or `Z`
  (`z.iso.datetime({ offset: true })`).
- `durationMinutes`: integer 1..1440.
- Every instant must lie in `2000-01-01T00:00:00Z <= t < 2100-01-01T00:00:00Z`; outside it is a
  400 `VALIDATION_FAILED` (never a database error).

## 6. Routes

Declare `GET /active` before `GET /:id`.

| Method | Path | Body / query | Success | Errors |
|---|---|---|---|---|
| GET | /api/learning-sessions/active | — | 200 `ActiveSessionResponse` | |
| POST | /api/learning-sessions/start | `{ directionId, topicId?, title?, notes? }` | 201 `LearningSession` (RUNNING, TIMER, `startedAt = now`) | 404 direction; 404 topic missing or in another direction; 409 `SESSION_ALREADY_ACTIVE`; 409 `SESSION_OVERLAP` |
| POST | /api/learning-sessions/:id/pause | — | 200 (PAUSED; new pause at now) | 404; 409 `SESSION_NOT_RUNNING` (paused or completed) |
| POST | /api/learning-sessions/:id/resume | — | 200 (RUNNING; open pause closed at now) | 404; 409 `SESSION_NOT_PAUSED` |
| POST | /api/learning-sessions/:id/stop | `{ endedAt?: instant }` (default now) | 200 (COMPLETED, `durationSeconds` set) | 404; 409 `SESSION_ALREADY_COMPLETED`; 400 `INVALID_END_TIME` (before `startedAt` or after now) |
| POST | /api/learning-sessions | `{ directionId, topicId?, title?, notes?, startedAt, durationMinutes }` | 201 `LearningSession` (MANUAL, COMPLETED) | 400 `INVALID_TIME_RANGE` (ends after now); 404 direction/topic; 409 `SESSION_OVERLAP` |
| GET | /api/learning-sessions | `from?`, `to?` (filter `from <= startedAt < to`), `directionId?`, `topicId?`, `type?`, `page` (≥1, default 1), `pageSize` (1..100, default 20) | 200 `SessionPage`: COMPLETED sessions only, ordered `startedAt DESC, id DESC` | 400 `from >= to` |
| GET | /api/learning-sessions/:id | — | 200 `LearningSession` (any state) | 404 |
| PATCH | /api/learning-sessions/:id | `{ directionId?, topicId?, title?, notes?, startedAt?, durationMinutes? }` (at least one key) | 200 `LearningSession` | 404; 404 direction/topic; 400 `TIMER_TIMES_LOCKED` (`startedAt`/`durationMinutes` on a TIMER session); 400 `INVALID_TIME_RANGE`; 409 `SESSION_OVERLAP` |
| DELETE | /api/learning-sessions/:id | — | 204 (any state: deleting an open session discards it; pauses go by CASCADE) | 404 |

PATCH details:
- Works in any state for `directionId`, `topicId`, `title` and `notes` (the topic can be picked
  while the timer runs).
- If `directionId` changes and `topicId` is not sent, the topic is cleared (set to null). The UI
  always sends both.
- MANUAL: `startedAt` alone keeps the duration; `durationMinutes` alone keeps the start; the
  server recomputes `endedAt` and `durationSeconds`, then applies the manual rules again.

Messages (English, shown to the user as they are):

| code | message |
|---|---|
| `SESSION_ALREADY_ACTIVE` | A learning session is already running. Stop it before starting a new one. |
| `SESSION_OVERLAP` | This time overlaps another learning session. |
| `SESSION_NOT_RUNNING` | Only a running session can be paused. |
| `SESSION_NOT_PAUSED` | Only a paused session can be resumed. |
| `SESSION_ALREADY_COMPLETED` | This session has already been stopped. |
| `INVALID_END_TIME` | The end time must be between the session start and now. |
| `INVALID_TIME_RANGE` | A logged session must end in the past. |
| `TIMER_TIMES_LOCKED` | The times of a timer session cannot be changed. Delete it and log it by hand instead. |

## 7. Concurrency

- pause, resume, stop, PATCH and DELETE run in one transaction that first locks the session
  row (`SELECT … FOR UPDATE`) and then checks the state. A double-clicked Stop gives one 200
  and one 409.
- start and manual create check for the friendly errors first, but the database decides:
  two simultaneous starts give one 201 and one 409 `SESSION_ALREADY_ACTIVE`, and a manual
  session racing a start gives 409 `SESSION_OVERLAP`.
- Prisma transaction conflicts (P2028/P2034, including a deadlock) become 409 `CONFLICT`
  "This session is being changed right now. Try again in a moment." While starting, the service
  first checks for an open session and answers `SESSION_ALREADY_ACTIVE` when there is one.
  TopicsService and DirectionsService map the same conflicts to 409 instead of a 500.
- Lock order is always direction first, then session rows. PATCH that touches direction or
  topic locks the target direction FOR SHARE before the session row, the same order as
  TopicsService.remove (direction FOR UPDATE, then the sessions of the topic), so the two
  cannot deadlock.
- The history list reads count, sum and page in one REPEATABLE READ transaction, so `total`,
  `totalSeconds` and `items` always agree.

## 8. Changes to existing modules

- **TopicsService.remove** (D5): inside its existing locked transaction, before deleting the
  topic: `UPDATE learning_sessions SET topic_id = NULL, updated_at = now() WHERE topic_id = $id`.
  The FK stays RESTRICT, so any other delete path fails loudly instead of losing history.
- **DirectionsService.remove** (D5): 409 `CONFLICT` "This direction has learning sessions."
  after the existing topics check; also map the FK violation (P2003) from a race to the same 409.
- Update core-api.md (topic DELETE row, direction DELETE row) to match.

## 9. Activity log

Recorded inside the same transaction (`ActivityService.record(entry, tx)`); entityType
`learning_session`; metadata `{ type, durationSeconds, directionId, topicId }`. No titles or
notes in metadata.

| action | when | description example |
|---|---|---|
| `SESSION_COMPLETED` | stop | `Completed a 1 h 25 min session in Software Engineering` |
| `SESSION_LOGGED` | manual create | `Logged a 45 min session in System Design` |
| `SESSION_DELETED` | DELETE of a completed session | `Deleted a 45 min session in System Design` |
| `SESSION_DISCARDED` | DELETE of an open session | `Discarded a running session in System Design` |

start, pause, resume and PATCH are not logged (they would bury the interesting events).
Duration text: `< 1 min`, `45 min`, `1 h`, `1 h 25 min`.

## 10. Frontend

Folder `frontend/src/features/sessions/`.

- `sessionsApi.ts`: RTK Query endpoints for every route. Tags: `ActiveSession` and
  `LearningSession` (a `LIST` id plus one per id). Every mutation invalidates `ActiveSession`
  and the `LearningSession` LIST.
- `time.ts` (pure, unit-tested): `activeMs(session, nowMs)` with the same rule as §3;
  `formatClock(ms)` → `H:MM:SS` (hours unbounded); `formatDuration(seconds)` → the §9 text;
  local-date helpers (start of a local day or Monday week or month as an instant, local
  date + time → ISO).
- **Clock correction:** when `/active` loads, `offset = serverTime − Date.now()`. The live time
  uses `Date.now() + offset`. A 1-second `setInterval` only re-renders while RUNNING; the value
  always comes from the timestamps (SRS 4.5), never from counting ticks.
- **`TimerBar.tsx`**, rendered by `AppLayout` above `<Outlet />` on every page:
  - Idle: "No session running", a "Start session" button that opens a small form (direction
    select, optional topic select for that direction with nested topics indented, optional
    title) and a "History" link to `/sessions`.
  - Open: direction (colour dot), topic and title; the live time (`role="timer"`, no
    `aria-live`, so screen readers are not flooded); a "Paused" badge; Pause or Resume; Stop
    (stops now); "Stopped earlier…" (opens a `datetime-local` input, min = start, max = now,
    then sends `endedAt`); Discard (confirm "Discard this session? Its time will not be
    saved.", then DELETE); a "History" link.
  - After 12 hours running, a hint: "Running for more than 12 hours. Forgot to stop? Use
    Stopped earlier…".
  - Refetch `/active` on mount and when the window regains focus or the tab becomes visible, so
    another tab or device stays in sync. No polling.
  - 409/400 errors are shown with the existing ApiErrorMessage pattern, and the active session
    is refetched after a 409.
- **`SessionsPage.tsx`** at `/sessions` (a child route of the layout, like `/notes`; not in the
  sidebar):
  - Filters kept in the URL: period (This week from Monday, Last 7 days, This month, All time,
    Custom from/to dates), direction, type. Reuse the library's list patterns and Pagination.
  - Summary line: `Total: 5 h 20 min · 12 sessions`.
  - Rows grouped under local-day headings: time range (`10:00–11:25`), duration, direction
    chip, topic, title, a Timer/Manual badge, an expandable notes line, Edit and Delete
    (confirm).
  - "Log session" opens the manual form: direction, topic, date (default today), start time,
    duration (hours + minutes → `durationMinutes`), title, notes. Client check: the end is not
    in the future. The server's 409 overlap message is shown on the form.
  - Edit: direction, topic, title and notes; for MANUAL also date, start time and duration. For
    TIMER the time fields are not shown, with the `TIMER_TIMES_LOCKED` sentence as a hint.
- **Direction page:** a "Start session" button in the header and a small "Start" action on each
  topic row, both disabled with the reason ("A session is already running") while one is open.
- Router: add `{ path: 'sessions', element: <SessionsPage /> }` next to notes/resources.
- Desktop and 360 px mobile: the bar wraps, with no horizontal scrolling. Keyboard-usable,
  visible focus, and the existing CSS variables and patterns.

## 11. Tests

- Backend unit: active-duration (pauses, clipping, open pause, earlier stop, floor), state
  derivation, schemas, duration text.
- Backend DB (`test/db/sessions.db-spec.ts`, injectable clock): every constraint in §2; the full
  start → pause → resume → stop flow; earlier stop that deletes or closes pauses; manual
  create/edit and its rules; overlap (manual vs manual, manual vs open timer, touching ends
  allowed); two concurrent starts; concurrent stop + pause; topic delete detaches sessions;
  direction delete 409; list filters, paging, `totalSeconds`; activity rows.
- Backend e2e: 401 without a session, 403 without CSRF or with a foreign Origin, 400 on bad
  input, route order (`/active` is not taken as `:id`).
- Frontend: time.ts; TimerBar (idle → start → pause → resume → stop; the live time computed
  from timestamps with fake timers; restore after reload; earlier stop; discard; 409 shown);
  SessionsPage (filters to query, totals, grouping, manual form, edit TIMER vs MANUAL, delete,
  overlap error); the direction page start buttons.

## 12. Open items

- Analytics (Phase 8) reads `duration_seconds` of COMPLETED sessions; no-overlap (D2) keeps
  sums honest. The time zone for "today" and "this week" in Analytics is decided then.
- Planner (Phase 7) has no link to sessions (SRS 4.4).
- The UI cannot yet change the topic of a running session. PATCH allows it, but the timer bar
  has no control for it; the topic can be chosen at start or edited after Stop.
- On phones the sidebar sits above the content, so the timer bar appears below the whole menu.
  A collapsible mobile menu belongs to the Phase 10 UI polish.
- The pg driver prints `DeprecationWarning: Calling client.query() when the client is already
  executing a query` in DB tests (library lists and sessions alike). It comes from Prisma's
  parallel relation loading, not from our code. pg 9 turns it into an error, so check it before
  upgrading pg or Prisma.
- `test/db/auth.db-spec.ts` (Phase 1) failed 3 tests once in a full `db:verify` run (TOTP replay
  and lockout) and passed when run again alone. They are probably timing-sensitive around the
  30-second TOTP window; look at them before CI relies on `db:verify`.
