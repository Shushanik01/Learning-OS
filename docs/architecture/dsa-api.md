# Learning OS — Data Structures & Algorithms contract (Phase 6.2)

Pattern-first DSA practice: patterns, problems, attempts and the DSA page (SRS section 6, §17
"DSA progress counts unique problems", §18 indexes). The backend and the frontend are built
against this document; change the code and this document together. If an implementation finds
the contract wrong, it follows it as written and reports the problem instead of deviating.

General rules are those of [core-api.md](core-api.md): routes under `/api`, the global
AuthGuard (session cookie; `X-CSRF-Token` and an allowed Origin on writes; never `@Public()`),
camelCase JSON, ISO-8601 timestamps, UUID ids, `null` for empty optional values, the error body
`{ statusCode, code, message, errors?, requestId }`, `z.strictObject` for every body and query,
and `z.uuid()` for path ids.

## 1. Decisions

| # | Decision |
|---|---|
| D1 | **Pattern-first** (SRS). A problem belongs to one or more patterns, exactly one of them primary. The 14 SRS patterns are seeded; the list stays open (add, rename, reorder, delete). *(Product Owner, 2026-12-31)* |
| D2 | **Progress counts unique problems.** A problem in three patterns counts once overall (and once in each pattern's own count). **Solved = SOLVED + REVIEW**, because a REVIEW problem was solved before; REVIEW is still shown separately as "to review". *(PO, 2026-12-31)* |
| D3 | **A new attempt updates the status** in the same transaction (§3). An attempt dated before the latest existing attempt leaves the status alone. The status can also be set by hand. *(PO, 2026-12-31)* |
| D4 | **A pattern IS a topic** of the new fixed direction `dsa` ("Data Structures & Algorithms"). Its name, description and order live on that topic, not on `dsa_patterns` (the SRS lists them on `dsa_patterns`; storing them once means they can never disagree). So sessions, notes and resources link to a pattern like to any topic, and renaming, reordering and deleting a pattern use the existing topic routes. |
| D5 | Problem titles are unique without regard to case (`Two Sum` = `two sum`): progress counts unique problems, so an accidental duplicate would be wrong data. |
| D6 | An attempt's `result` and `attemptedAt` are fixed once logged; its notes and time spent can be edited. A wrong attempt is deleted and logged again. Deleting an attempt does not change the problem status (fix it by hand if needed). Deleting a problem deletes its attempts and pattern links. |
| D7 | No embedded editor, auto-check or platform sync (SRS). Charts belong to Analytics (Phase 8); the DSA page shows the summary numbers of §4 now. |

## 2. Data model (migration `20261231100000_dsa`, already written and tested)

- `dsa_patterns`: `id`, `topic_id` (UNIQUE, FK → topics **CASCADE**), timestamps.
- `dsa_problems`: `id`, `title` VARCHAR(250), `description` TEXT NULL, `difficulty`
  (`EASY | MEDIUM | HARD`), `status` (`NOT_STARTED | IN_PROGRESS | SOLVED | REVIEW`, default
  NOT_STARTED), `platform` VARCHAR(50) NULL, `problem_url` / `solution_url` VARCHAR(2048) NULL,
  timestamps. Indexes on `status`, `difficulty`.
- `dsa_pattern_problems`: PK `(pattern_id, problem_id)`; `pattern_id` FK → dsa_patterns
  **RESTRICT**; `problem_id` FK → dsa_problems **CASCADE**; `is_primary` BOOLEAN; `sort_order`
  INTEGER (the problem's order inside the pattern, appended as max + 1). Index on `problem_id`.
- `dsa_problem_attempts`: `id`, `problem_id` FK → dsa_problems **CASCADE**, `result`
  (`FAILED | SOLVED`), `time_spent_seconds` BIGINT NULL, `approach_notes`, `mistakes`,
  `solution_notes` (TEXT NULL), `attempted_at`, timestamps. Index `(problem_id, attempted_at)`.
- The migration also inserts the fixed direction `('Data Structures & Algorithms', 'dsa')` and the
  14 patterns as root topics of it (sortOrder 0..13), each with a `dsa_patterns` row. Running
  the seed part twice changes nothing.

Hand-written (checked by `prisma/verify-hand-written-constraints.sql`):

| Name | Rule |
|---|---|
| `dsa_problems_title_lower_key` | unique index on `lower(title)` |
| `dsa_pattern_problems_one_primary_key` | unique partial index `(problem_id) WHERE is_primary`: at most one primary per problem |
| `dsa_problem_attempts_time_spent_check` | `time_spent_seconds IS NULL OR 1..86400` |

Not in the database, so the service guarantees it (and DB tests prove it): every problem has
**at least one** pattern and **exactly one** primary; a pattern's topic is a **root topic of the
`dsa` direction**.

What the foreign keys do, and how the API answers:
- Deleting a pattern's topic cascades to `dsa_patterns`, which RESTRICT on
  `dsa_pattern_problems.pattern_id` stops while the pattern has problems: PostgreSQL 23503 /
  Prisma P2003 naming `dsa_pattern_problems_pattern_id_fkey` → 409 `PATTERN_HAS_PROBLEMS`.
- Inserting a link to a pattern that was just deleted: P2003 on the same constraint → 404
  `NOT_FOUND` "Pattern not found".
- Unique violation on `dsa_problems_title_lower_key` → 409 `PROBLEM_TITLE_TAKEN`.

## 3. Status rules (D3)

`POST /api/dsa/problems/:id/attempts` runs in one transaction:

1. Lock the problem row (`SELECT … FOR UPDATE`); 404 if it does not exist.
2. Read `latest = MAX(attempted_at)` of its existing attempts, and
   `wasSolved = status IN (SOLVED, REVIEW) OR EXISTS (an attempt with result SOLVED)`.
3. Insert the attempt.
4. If `latest IS NULL` or `attemptedAt >= latest` (a tie counts as latest):
   - result SOLVED → status `SOLVED`;
   - result FAILED → `REVIEW` if `wasSolved`, else `IN_PROGRESS`.
   Otherwise (an older attempt logged late) the status does not change.
5. Write the status only if it changed (that also bumps `updated_at`).

Put the decision in a pure function (`nextStatus({ current, wasSolved, result, isLatest })`) with
unit tests for every row. PATCH `status` sets any of the four values by hand.

## 4. Shapes

```ts
type DsaDifficulty = 'EASY' | 'MEDIUM' | 'HARD'
type DsaProblemStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'SOLVED' | 'REVIEW'
type DsaAttemptResult = 'FAILED' | 'SOLVED'

interface DsaPattern {
  id: string
  topicId: string
  name: string                 // the topic's name
  description: string | null   // the topic's description
  sortOrder: number            // the topic's sortOrder
  problemCount: number         // problems linked to this pattern, primary or not
  solvedCount: number          // of those, status SOLVED or REVIEW
  reviewCount: number          // of those, status REVIEW
}

interface DsaPatternRef { id: string; topicId: string; name: string; isPrimary: boolean }

interface DsaProblemSummary {
  id: string
  title: string
  difficulty: DsaDifficulty
  status: DsaProblemStatus
  platform: string | null
  problemUrl: string | null
  patterns: DsaPatternRef[]    // the primary first, then by the pattern topic's sortOrder, name
  attemptCount: number
  lastAttemptAt: string | null
  lastResult: DsaAttemptResult | null  // of the latest attempt: attemptedAt DESC, createdAt DESC, id DESC
  createdAt: string
  updatedAt: string
}

interface DsaAttempt {
  id: string
  problemId: string
  result: DsaAttemptResult
  timeSpentSeconds: number | null
  approachNotes: string | null
  mistakes: string | null
  solutionNotes: string | null
  attemptedAt: string
  createdAt: string
  updatedAt: string
}

interface DsaProblem extends DsaProblemSummary {
  description: string | null
  solutionUrl: string | null
  attempts: DsaAttempt[]       // attemptedAt DESC, createdAt DESC, id DESC
}

interface DsaAttemptCreated { attempt: DsaAttempt; problem: DsaProblem }

interface DsaSummary {
  totalProblems: number
  solved: number               // SOLVED + REVIEW
  review: number
  inProgress: number
  notStarted: number
  byDifficulty: Record<DsaDifficulty, { total: number; solved: number }>  // all three keys always present
  attempts: { total: number; solved: number; failed: number }
  successRate: number | null   // round(100 * solved attempts / all attempts); null when there are none
  timeSpentSeconds: number     // SUM(time_spent_seconds) over all attempts; unknown counts as 0
}
```

BIGINT `time_spent_seconds` is converted with `Number()` in the mapper. Counts come from
PostgreSQL aggregates (`COUNT`, `COUNT(*) FILTER (…)`, `SUM`), not by loading rows into Node.
The summary reads in one REPEATABLE READ transaction so its numbers agree with each other.

## 5. Input rules

- `title`: trimmed, 1..250. `description`: trimmed, max 10000, `""` → null.
- `platform`: trimmed, max 50, `""` → null (free text; the UI suggests LeetCode, NeetCode,
  HackerRank, Codeforces, AtCoder, GeeksforGeeks).
- `problemUrl`, `solutionUrl`: the resource URL rules of core-api.md (reuse `resourceUrl` from
  `src/library/resource-url.ts`), `""` → null.
- `difficulty`: required on create. `status`: optional on create (default NOT_STARTED).
- `patternIds`: 1..20 unique uuids; `primaryPatternId`: one of `patternIds`, else 400
  `VALIDATION_FAILED`. An unknown pattern id → 404 `NOT_FOUND` "Pattern not found".
- PATCH problem: if `patternIds` is sent, `primaryPatternId` must be sent too (400
  `VALIDATION_FAILED`); the two replace the links (kept links keep their `sortOrder`, new links
  are appended). `primaryPatternId` alone must be one of the problem's current patterns, else
  400 `PRIMARY_PATTERN_NOT_LINKED`.
- Pattern create: `name` trimmed 1..200 (the topic rule), `description` trimmed max 5000,
  `""` → null.
- Attempt create: `result` required. `attemptedAt`: optional ISO-8601 instant with an offset or
  `Z` (default: now from the injectable clock); `2000-01-01 <= t < 2100-01-01` else 400
  `VALIDATION_FAILED`; later than now + 5 minutes (drift allowance) → 400
  `INVALID_ATTEMPT_TIME`. `timeSpentSeconds`: integer 1..86400 or null. `approachNotes`,
  `mistakes`, `solutionNotes`: trimmed, max 10000 each, `""` → null.
- Attempt PATCH: only `timeSpentSeconds`, `approachNotes`, `mistakes`, `solutionNotes`, at least
  one key; `result` or `attemptedAt` in the body is a 400 (strict object).
- Problem list query: `patternId?`, `status?`, `difficulty?`, `search?` (trimmed, max 200,
  case-insensitive substring of title OR platform; escape `%` and `_` with `escapeLike`),
  `page` (≥1, default 1), `pageSize` (1..100, default 20).

Use one injectable clock for "now" (`DSA_CLOCK`, `{ now(): Date }`, default `new Date()`), the
same pattern as `SESSION_CLOCK`, so DB tests can fix the time.

## 6. Routes

| Method | Path | Body / query | Success | Errors |
|---|---|---|---|---|
| GET | /api/dsa/summary | — | 200 `DsaSummary` | |
| GET | /api/dsa/patterns | — | 200 `DsaPattern[]`, ordered by topic sortOrder, name, id | |
| POST | /api/dsa/patterns | `{ name, description? }` | 201 `DsaPattern`: a new root topic of `dsa`, appended last, plus its `dsa_patterns` row, in one transaction | 409 `CONFLICT` (a root topic of `dsa` already has the name; the existing topic message) |
| GET | /api/dsa/problems | query of §5 | 200 `Page<DsaProblemSummary>`. With `patternId`: ordered by that link's sortOrder, then title, id. Without: createdAt DESC, id DESC | |
| POST | /api/dsa/problems | `{ title, difficulty, status?, description?, platform?, problemUrl?, solutionUrl?, patternIds, primaryPatternId }` | 201 `DsaProblem` | 400; 404 pattern; 409 `PROBLEM_TITLE_TAKEN` |
| GET | /api/dsa/problems/:id | — | 200 `DsaProblem` | 404 |
| PATCH | /api/dsa/problems/:id | any of the create keys (at least one) | 200 `DsaProblem` | 400; 400 `PRIMARY_PATTERN_NOT_LINKED`; 404; 409 `PROBLEM_TITLE_TAKEN` |
| DELETE | /api/dsa/problems/:id | — | 204 (attempts and links go by CASCADE) | 404 |
| POST | /api/dsa/problems/:id/attempts | `{ result, attemptedAt?, timeSpentSeconds?, approachNotes?, mistakes?, solutionNotes? }` | 201 `DsaAttemptCreated` | 400; 400 `INVALID_ATTEMPT_TIME`; 404 |
| PATCH | /api/dsa/attempts/:id | `{ timeSpentSeconds?, approachNotes?, mistakes?, solutionNotes? }` | 200 `DsaAttempt` | 400; 404 |
| DELETE | /api/dsa/attempts/:id | — | 204 (status unchanged, D6) | 404 |

Renaming, reordering and deleting a pattern use the topic routes with `pattern.topicId`
(`PATCH /api/topics/:id`, `POST /api/topics/:id/move` with `parentTopicId: null`,
`DELETE /api/topics/:id`). They get these rules (§8):

| Route | Rule |
|---|---|
| POST /api/learning-directions/:directionId/topics | for the `dsa` direction → 409 `DSA_TOPICS_ARE_PATTERNS` (patterns are created with POST /api/dsa/patterns) |
| POST /api/topics/:id/move | a topic of `dsa` with `parentTopicId` not null → 409 `PATTERN_STAYS_TOP_LEVEL` |
| DELETE /api/topics/:id | a pattern that still has problems → 409 `PATTERN_HAS_PROBLEMS` (checked first, and the P2003 of a race mapped to the same answer); otherwise the topic and, by CASCADE, the pattern go; its sessions are detached as for any topic |

Messages (English, shown to the user as they are):

| code | status | message |
|---|---|---|
| `PROBLEM_TITLE_TAKEN` | 409 | A problem with this title already exists. |
| `PATTERN_HAS_PROBLEMS` | 409 | This pattern still has problems. Move them to another pattern or delete them first. |
| `PRIMARY_PATTERN_NOT_LINKED` | 400 | The primary pattern must be one of the problem's patterns. |
| `INVALID_ATTEMPT_TIME` | 400 | The attempt time cannot be in the future. |
| `DSA_TOPICS_ARE_PATTERNS` | 409 | Topics of Data Structures & Algorithms are its patterns. Add a pattern on the DSA page. |
| `PATTERN_STAYS_TOP_LEVEL` | 409 | A DSA pattern stays at the top level. |

## 7. Concurrency

- Attempt create, problem PATCH and problem DELETE lock the problem row first
  (`SELECT … FOR UPDATE`). Two attempts logged at the same moment are applied one after the
  other, so the second sees the first one's status.
- A link insert takes a key-share lock on the pattern row (foreign key check), and deleting the
  pattern's topic cascades into that row, so the two cannot both succeed: either the link
  commits first and the delete gets `PATTERN_HAS_PROBLEMS`, or the delete commits first and the
  link gets 404 "Pattern not found" (§2).
- `sortOrder` of a new link is `MAX + 1` inside the pattern; two problems added to the same
  pattern at once may get the same number. That is harmless (the list then orders by title)
  and needs no lock.
- Prisma transaction conflicts (P2028/P2034, deadlocks included) → 409 `CONFLICT` "This problem
  is being changed right now. Try again in a moment." (`src/common/db-errors.ts` has the
  helpers.)

## 8. Changes to existing modules

- **`src/directions/fixed-directions.ts`**: add `{ slug: 'dsa', name: 'Data Structures &
  Algorithms' }` right after `cs-fundamentals` (the sidebar order, which also orders
  GET /api/learning-directions). `fixed-directions.spec.ts` compares the list with the
  migrations' INSERTs: make it read both `20261218120000_…` and `20261231100000_dsa`, and expect
  nine slugs. The `dsa` direction is fixed: it cannot be renamed or deleted (existing rule).
- **TopicsService**: the three rules of §6. Look the direction up by slug (`dsa`), not by name.
- **DB test helpers**: `truncateAll()` also empties the DSA tables. Add `seedDsaPatterns(prisma)`
  that runs the seed part of the migration file (read it the way `roadmaps.db-spec.ts` does;
  needs `seedFixedDirections` first).
- **core-api.md**: the fixed directions list (nine), the three topic route rules, the activity
  list, and the frontend wiring note ("/dsa opens the DSA page, not DirectionPage").

## 9. Activity log

Recorded inside the same transaction (`ActivityService.record(entry, tx)`). No notes, mistakes
or descriptions in metadata.

| action | entityType | when | description example | metadata |
|---|---|---|---|---|
| `DSA_PATTERN_CREATED` | `dsa_pattern` | POST pattern | `Added pattern "Monotonic Stack"` | `{ topicId }` |
| `DSA_PROBLEM_CREATED` | `dsa_problem` | POST problem | `Added problem "Two Sum"` | `{ difficulty }` |
| `DSA_PROBLEM_DELETED` | `dsa_problem` | DELETE problem | `Deleted problem "Two Sum"` | `{ attemptCount }` |
| `DSA_PROBLEM_STATUS_CHANGED` | `dsa_problem` | PATCH that changes `status` | `Marked "Two Sum" as Review` | `{ from, to }` |
| `DSA_ATTEMPT_LOGGED` | `dsa_problem` | POST attempt | `Solved "Two Sum"` / `Attempted "Two Sum" (not solved)` | `{ attemptId, result, timeSpentSeconds, statusFrom, statusTo }` |

Deleting a pattern is logged by the topic route as `TOPIC_DELETED`, like any topic. Attempt
PATCH and DELETE are not logged.

## 10. Frontend

Folder `frontend/src/features/dsa/`. English UI text, like the rest of the app.

- **`dsaApi.ts`** (RTK Query, injected into `services/api.ts`): every route of §6, plus
  `renameDsaPattern`, `moveDsaPattern` and `deleteDsaPattern`, which call the topic routes with
  `topicId`. Tags: `DsaSummary`, `DsaPattern`, `DsaProblem` (a `LIST` id plus one per id). Any
  problem or attempt change invalidates `DsaSummary`, `DsaPattern` (the counts) and the touched
  `DsaProblem` ids plus `LIST`. Pattern changes also invalidate the `Topic` tags the directions
  and sessions features use, so topic pickers (for example Start session) see the new names.
- **Routing**: `/dsa` renders `DsaPage` instead of the placeholder (the nav item keeps no
  `directionSlug`, so DirectionPage is not used). Add `/dsa/problems/:problemId` →
  `DsaProblemPage` as a child route of the layout (not in the sidebar). The `dsa` direction is
  found with the existing `useGetDirectionBySlugQuery('dsa')`.
- **`DsaPage`**:
  - Header: "Data Structures & Algorithms" and the existing `StartSessionButton` for the `dsa`
    direction.
  - Summary: "12 / 40 solved (30%)" with a progress bar; "3 to review · 5 in progress · 20 not
    started"; by difficulty "Easy 8/15 · Medium 3/20 · Hard 1/5"; "55 attempts · 62% success ·
    14 h 20 min" (reuse `formatDuration` from `features/sessions/time.ts`; "—" when there are no
    attempts).
  - Tabs with the existing WAI-ARIA tabs pattern of DirectionPage: **Problems**, **Patterns**,
    **Notes**, **Resources**. Notes and Resources reuse `NotesPanel` and `ResourcesPanel` with
    the `dsa` direction id. The active tab is kept in the URL (`?tab=`).
  - **Problems** tab: filters kept in the URL (pattern, status, difficulty, search, page) and
    reset the page to 1 when they change. "Add problem" opens the problem form. Each row: the
    title (a link to the problem page), a difficulty badge, a status badge, pattern chips (the
    primary first and marked "primary" for screen readers), "3 attempts · last: Solved", and an
    external link to `problemUrl` (`target="_blank" rel="noopener noreferrer"`, http/https
    only). Existing `Pagination`. Empty state: "No problems yet. Add the first one."
  - **Patterns** tab: one row per pattern in order: name, description, "3 / 10 solved" with a
    small bar, "2 to review", and actions: **Problems** (opens the Problems tab filtered by it),
    **Start** (starts a session on the pattern's topic; reuse the topic-row start action of
    Phase 5), **Edit** (name, description), **Up** / **Down**, and **Delete**, disabled with the
    reason "Move or delete its problems first" while `problemCount > 0` (confirm "Delete the
    pattern "X"?" otherwise). "Add pattern" form at the top.
- **Problem form** (create and edit): title, difficulty (select), patterns (a checkbox per
  pattern, plus a "Primary" radio among the checked ones; checking the first pattern makes it
  primary; unchecking the primary moves primary to the first remaining checked pattern), status
  (only when editing; create uses Not started), platform (`input` with a `datalist` of the §5
  suggestions), problem URL, solution URL, description. Client checks mirror §5; server errors
  (409 title, 400) are shown with `ApiErrorMessage`.
- **`DsaProblemPage`** (`/dsa/problems/:problemId`): a "Back to problems" link; title,
  difficulty, a status select that PATCHes at once (and an `aria-live="polite"` note after it
  changes), patterns, platform, links, description (plain text, `white-space: pre-wrap`); Edit
  and Delete ("Delete "Two Sum" and its 3 attempts?"; then navigate to `/dsa`).
  - **Attempts**: "Log attempt" form: result (radio: Solved / Not solved), date and time
    (default now, using the server clock offset of `useServerClock` from sessions), time spent
    in minutes (optional, 1..1440, sent as seconds), approach, mistakes, solution notes. After
    saving, show "Status is now Solved" (from `problem.status`) and clear the form. The list,
    newest first: date and time, a result badge, time spent, and the three notes in an
    expandable area. Edit (time spent and notes only, with the hint "The result and time are
    fixed. Delete the attempt and log it again to change them.") and Delete (confirm "Delete
    this attempt? The problem status will not change.").
  - 404 → "Problem not found" with a link back to `/dsa`.
- Labels: Easy / Medium / Hard; Not started / In progress / Solved / Review; Solved / Not solved.
- Desktop and 360 px mobile without horizontal scrolling; keyboard-usable; visible focus; the
  existing CSS variables and patterns (`features/dsa/dsa.css`).

## 11. Tests

- **Backend unit**: `nextStatus` (every row of §3), schemas (the §5 rules, primary in
  patternIds, strict attempt PATCH), mapper (pattern order, `lastResult` tie-breaks, BIGINT),
  activity description text.
- **Backend DB** (`test/db/dsa.db-spec.ts`, fixed clock): the three hand-written rules; seed
  helper and seeded patterns (14, root topics of `dsa`, order); pattern create (name clash 409);
  problem create/get/patch/delete; link replacement keeps sortOrder of kept links; primary
  rules; title clash in another case → 409; attempt status rules including an older attempt and
  a tie; two concurrent attempts; PATCH status by hand; attempt PATCH/DELETE (status unchanged);
  topic route rules (create in `dsa` → 409, move a pattern under a parent → 409, delete with
  problems → 409, delete without problems removes the pattern and detaches sessions); delete
  pattern racing a link insert gives one of the two §7 answers, never a 500; summary numbers
  (unique problems, REVIEW counted as solved, success rate, time); list filters, order, paging;
  activity rows.
- **Backend e2e**: 401 without a session, 403 without CSRF or with a foreign Origin, 400 on bad
  input, 404 on unknown ids.
- **Frontend**: DsaPage summary text; filters ↔ URL ↔ query; problem form (primary handling,
  client checks, 409 shown); Patterns tab (Delete disabled with its reason, Up/Down, add,
  rename); problem page (status select, log attempt → new status shown, attempt edit limited to
  its fields, delete confirms, 404 state); the pattern Start action.

## 12. Open items

- Analytics charts (Phase 8): per-pattern performance, time trends, difficulty distribution.
- Reviews (Phase 7): `review_items.source_dsa_problem_id` and an "Add to reviews" action.
- Interview Practice (6.3) links to DSA problems (`interview_practice_dsa_problems`).
- No UI yet to reorder problems inside a pattern (`sort_order` is stored).
- Subtopics under a pattern are refused for now (patterns stay top-level).
- GET /api/learning-directions also returns the `dsa` direction with the generic topic-status
  progress, which says nothing about problems. Nothing shows it today; the Dashboard (Phase 8)
  should use `DsaSummary` for DSA instead.
- Dashboard quick action "Add DSA Problem" (Phase 8).
- "Back to problems" on the problem page opens plain `/dsa`, so the list filters are lost.
- Editing an attempt works in whole minutes: a stored 90 s shows as 2 min and is only
  rewritten if the user changes it.
- PATCH of a problem sets `updated_at` by hand when only its pattern links change (Prisma
  skips an UPDATE whose fields are all unchanged); a DB test covers it.
- The frontend bundle is over Vite's 500 kB warning; route-level code splitting belongs to the
  Phase 10 performance work.
