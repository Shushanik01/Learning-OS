# Learning OS — Core API contract (Phase 2 + 3)

Directions, Topics, Notes, Resources and Tags. Backend and frontend are built against this
document; change the code and this document together. If an implementation finds the
contract wrong, it follows it as written and reports the problem instead of deviating.

All routes are under the global prefix `/api`. Every route is protected by the global
AuthGuard (session cookie; `X-CSRF-Token` header + allowed Origin on writes). Do not add
`@Public()` anywhere.

JSON field names are camelCase. Timestamps are ISO-8601 strings. IDs are UUID strings.
`null` (never `undefined`/missing) for empty optional values in responses.

Error body (already produced by GlobalExceptionFilter):
`{ statusCode, code, message, errors?: string[], requestId }`
- 400 `VALIDATION_FAILED` (zod) or `BAD_REQUEST`
- 404 `NOT_FOUND` — entity missing, or a referenced id (directionId/topicId/tagId/parentTopicId) missing
- 409 `CONFLICT` — duplicate name, refusal because of current state (see each route)

## Enums
- DirectionStatus: `ACTIVE | COMPLETED | PAUSED`
- TopicStatus: `NOT_STARTED | IN_PROGRESS | COMPLETED | PAUSED`
- TopicDifficulty: `BEGINNER | INTERMEDIATE | ADVANCED`
- NoteType: `GENERAL | TECHNICAL | INTERVIEW | LEARNING_SUMMARY | OTHER`
- ContentFormat: `MARKDOWN | PLAIN_TEXT`
- ResourceType: `ARTICLE | VIDEO | DOCUMENT | WEBSITE | REPOSITORY | OTHER`

## Shared input rules
- Strings are trimmed; a name/title that is empty after trimming is a 400.
- Optional text fields (description, content, url): `""` after trimming is stored as `null`.
- color: `^#[0-9A-Fa-f]{6}$` or null.
- Every body / query schema is a `z.strictObject` (unknown keys -> 400). Path ids are
  validated with `z.uuid()`.

---------------------------------------------------------------------------
# PHASE 2 — Learning Directions & Topics

## Fixed directions
A migration (written by the orchestrator) adds `learning_directions.slug` (nullable, unique,
`^[a-z0-9]+(-[a-z0-9]+)*$`) and inserts 8 fixed directions; the DSA migration
(`20261231100000_dsa`) adds the ninth, `dsa`. In sidebar order:

| slug                   | name                   |
|------------------------|------------------------|
| software-engineering   | Software Engineering   |
| ai-engineering         | AI Engineering         |
| cloud-devops           | Cloud & DevOps         |
| system-design          | System Design          |
| cs-fundamentals        | CS Fundamentals        |
| dsa                    | Data Structures & Algorithms |
| cyber-security         | Cyber Security         |
| mathematics            | Mathematics            |
| computational-thinking | Computational Thinking |

A direction with a slug is "fixed": `isFixed: true`. Fixed directions cannot be renamed
(409) or deleted (409). Their description, color and status can be edited. The API never
lets a client set or change a slug. The list of slugs is exported from
`backend/src/directions/fixed-directions.ts` (FIXED_DIRECTIONS).

### Seeded roadmaps (Phase 6.1)
Migration `20261228100000_seed_learning_roadmaps` gives four fixed directions a full roadmap
as **ordinary topics** (the user can rename, move, re-status or delete any of them):
`cs-fundamentals` (9 groups), `mathematics` (9), `computational-thinking` (10) and
`cyber-security` (12), with the group lists and order taken from SRS 9.3, 9.4, 9.5 and the Cyber
Security addendum. Each group has four level topics, `Foundation` (BEGINNER), `Intermediate`
(INTERMEDIATE), `Advanced` (ADVANCED) and `Advanced / Senior` (ADVANCED), and each level has 3–6
subtopics with the level's difficulty: 841 topics in all. The seed reuses a topic that already
has the same name under the same parent, appends new topics after existing siblings, skips a
missing direction, and changes nothing when it runs again. System Design, AI Engineering,
Cloud & DevOps and Software Engineering get no seed (SRS 9.1, 9.2: the user builds them).
`test/db/roadmaps.db-spec.ts` checks the result.

## Direction response
```ts
interface Direction {
  id: string
  slug: string | null
  isFixed: boolean            // slug !== null
  name: string
  description: string | null
  color: string | null
  status: DirectionStatus
  createdAt: string
  updatedAt: string
  progress: DirectionProgress
}
interface DirectionProgress {
  totalTopics: number         // all topics of the direction
  leafTopics: number          // topics that have no children
  completedLeafTopics: number // leaf topics with status COMPLETED
  percent: number             // integer 0..100 = round(100 * completedLeafTopics / leafTopics); 0 when leafTopics = 0
  byStatus: { NOT_STARTED: number; IN_PROGRESS: number; COMPLETED: number; PAUSED: number } // over ALL topics
}
```
Progress is computed on read with SQL aggregation (no stored counters). Topic statuses are
set manually by the user; a parent's status is NOT derived from its children.

## Direction routes
| Method | Path | Body / query | Success | Errors |
|---|---|---|---|---|
| GET | /api/learning-directions | — | 200 `Direction[]` ordered: fixed directions first in the table order above, then others by name | |
| GET | /api/learning-directions/:id | — | 200 `Direction` | 404 |
| GET | /api/learning-directions/by-slug/:slug | slug validated by the slug regex, max 60 | 200 `Direction` | 404 |
| POST | /api/learning-directions | `{ name: string(1..150), description?: string\|null (max 5000), color?: string\|null, status?: DirectionStatus }` | 201 `Direction` | 409 duplicate name |
| PATCH | /api/learning-directions/:id | same fields, all optional, at least one key | 200 `Direction` | 404; 409 duplicate name; 409 renaming a fixed direction (sending the SAME name is allowed) |
| DELETE | /api/learning-directions/:id | — | 204 | 404; 409 fixed; 409 has topics; 409 has learning sessions (Phase 5, sessions-api.md) |

Deleting a direction removes its note/resource links (DB cascade), never the notes/resources.

## Topic response
```ts
interface Topic {
  id: string
  directionId: string
  parentTopicId: string | null
  name: string
  description: string | null
  difficulty: TopicDifficulty | null
  status: TopicStatus
  sortOrder: number
  createdAt: string
  updatedAt: string
}
```

## Topic routes
The topics of the `dsa` direction are the DSA patterns ([dsa-api.md](dsa-api.md) section 6), so
three routes have an extra rule for them:

| Route | Rule for `dsa` |
|---|---|
| POST /api/learning-directions/:directionId/topics | 409 `DSA_TOPICS_ARE_PATTERNS` (patterns are created with POST /api/dsa/patterns) |
| POST /api/topics/:id/move | `parentTopicId` not null: 409 `PATTERN_STAYS_TOP_LEVEL` |
| DELETE /api/topics/:id | a pattern that still has problems: 409 `PATTERN_HAS_PROBLEMS` (checked first; the foreign-key error of a racing link gets the same answer); otherwise the pattern is deleted with its topic |

| Method | Path | Body / query | Success | Errors |
|---|---|---|---|---|
| GET | /api/learning-directions/:directionId/topics | — | 200 `Topic[]` (flat; ordered by sortOrder ASC, name ASC, id ASC — the client builds the tree from parentTopicId) | 404 direction |
| GET | /api/topics/:id | — | 200 `Topic` | 404 |
| POST | /api/learning-directions/:directionId/topics | `{ name: string(1..200), description?: string\|null (max 5000), difficulty?: TopicDifficulty\|null, status?: TopicStatus, parentTopicId?: uuid\|null }` | 201 `Topic`, appended as the LAST sibling (sortOrder = max sibling sortOrder + 1, or 0) | 404 direction; 404 parent not found **or parent in another direction**; 409 sibling with the same name |
| PATCH | /api/topics/:id | `{ name?, description?, difficulty?, status? }` (at least one key; NOT parentTopicId / sortOrder) | 200 `Topic` | 404; 409 sibling name |
| POST | /api/topics/:id/move | `{ parentTopicId: uuid\|null, position: int >= 0 }` | 200 `Topic` | 404 topic / parent (or parent in another direction); 409 parent is the topic itself or one of its descendants (cycle); 409 sibling name clash under the new parent |
| DELETE | /api/topics/:id | — | 204; its learning sessions are kept and their topic is set to null (Phase 5, sessions-api.md D5) | 404; 409 topic has subtopics ("Delete or move its subtopics first") |

### Move semantics (ordering + re-parenting in one operation)
In ONE transaction:
1. Lock the direction row (`SELECT ... FROM learning_directions WHERE id = $1 FOR UPDATE`) so
   all hierarchy writes of one direction are serialised (also used by create and delete).
2. Validate the new parent: exists, same direction, not the topic itself, not a descendant
   (recursive CTE over parent_topic_id).
3. Take the new sibling list (excluding the moved topic) ordered by sortOrder, name, id;
   clamp `position` to `0..siblings.length`; insert the topic there; rewrite sortOrder of
   that list to 0..n-1. If the parent changed, also renumber the OLD sibling list to 0..n-1.
4. Moving to the same parent and same position is a no-op that still returns 200.
Moving to another direction is not supported.

The database also has a trigger (`topics_prevent_cycle`, BEFORE UPDATE OF parent_topic_id)
that raises an error (SQLSTATE 23514 check_violation) if an update would create a cycle —
defence in depth; the service must detect cycles first and answer 409 itself, so the trigger
never fires in normal use.

## Activity log (Phase 8 Recent Activity reads it later)
`ActivityService.record({ actionType, entityType, entityId, description, metadata? }, tx?)`
(global module, `backend/src/activity/`). Inside a transaction pass the transaction client
`tx`, so the log row commits or rolls back together with the change; without it the service
uses the normal Prisma client. Record ONLY:
- DIRECTION_CREATED, DIRECTION_DELETED (entityType `learning_direction`)
- TOPIC_CREATED, TOPIC_DELETED, TOPIC_STATUS_CHANGED (metadata `{ from, to }`) (entityType `topic`)
- NOTE_CREATED, NOTE_DELETED (entityType `note`)
- RESOURCE_CREATED, RESOURCE_DELETED (entityType `resource`)
- DSA_PATTERN_CREATED (entityType `dsa_pattern`), DSA_PROBLEM_CREATED, DSA_PROBLEM_DELETED,
  DSA_PROBLEM_STATUS_CHANGED, DSA_ATTEMPT_LOGGED (entityType `dsa_problem`);
  see [dsa-api.md](dsa-api.md) section 9
description: short English sentence with the title/name, e.g. `Created topic "Linked lists"`.
Never put note content, URLs or descriptions into description/metadata.

---------------------------------------------------------------------------
# PHASE 3 — Notes, Resources & Tags

## Shared small shapes
```ts
interface DirectionRef { id: string; name: string; slug: string | null; color: string | null }
interface TopicRef { id: string; name: string; directionId: string }
interface TagRef { id: string; name: string; color: string | null }
interface Page<T> { items: T[]; total: number; page: number; pageSize: number }
```

## Linking rule (SRS 3.5)
"If a note/resource is linked to directions, its topics must belong to at least one of
those directions." Implemented so that it holds after EVERY write:

    stored directions = (requested directionIds, or the current ones when absent)
                        ∪ directions of the effective topics (requested topicIds,
                          or the current ones when absent)

So choosing a topic automatically links its direction, and a direction cannot be removed
while one of its topics stays linked (`PATCH { directionIds: [X] }` on a note linked to
topic T of direction D stores {X, D}). A request with neither array leaves both sets alone.
Unknown ids in directionIds / topicIds / tagIds -> 404 (whole request rejected, nothing
written). Ids are compared case-insensitively; duplicates are ignored. Max 50 ids per array.
On PATCH, an array that is present REPLACES the whole set; an absent array leaves that set
unchanged. Writes to one note/resource are serialised by locking its row
(`SELECT ... FOR UPDATE`), so two parallel PATCHes cannot break the rule.
If a linked tag/topic/direction is deleted at the very moment of a write, the database
foreign key refuses the write with 409.

## Tags
```ts
interface Tag { id: string; name: string; color: string | null; createdAt: string; noteCount: number; resourceCount: number }
```
| Method | Path | Body / query | Success | Errors |
|---|---|---|---|---|
| GET | /api/tags | query `{ search?: string(max 100) }` case-insensitive substring on name | 200 `Tag[]` ordered case-insensitively by name (compared in the API, not by the database collation) | |
| POST | /api/tags | `{ name: string(1..100), color?: string\|null }` | 201 `Tag` | 409 name exists (case-insensitive) |
| PATCH | /api/tags/:id | `{ name?, color? }` at least one | 200 `Tag` | 404; 409 |
| DELETE | /api/tags/:id | — | 204 (links removed by cascade) | 404 |

## Notes
```ts
interface NoteSummary {
  id: string; title: string; noteType: NoteType; contentFormat: ContentFormat
  excerpt: string | null      // whitespace collapsed, first 200 characters, taken from the first 4000 characters of content; null if no content
  createdAt: string; updatedAt: string
  directions: DirectionRef[]  // ordered by name
  topics: TopicRef[]          // ordered by name
  tags: TagRef[]              // ordered case-insensitively by name, like GET /api/tags
  fileCount: number
}
interface Note extends Omit<NoteSummary, 'excerpt'> { content: string | null }
```
| Method | Path | Body / query | Success | Errors |
|---|---|---|---|---|
| GET | /api/notes | query below | 200 `Page<NoteSummary>` | 404 never (unknown filter ids just give an empty page) |
| GET | /api/notes/:id | — | 200 `Note` | 404 |
| POST | /api/notes | `{ title: string(1..250), content?: string\|null (max 200000), noteType?, contentFormat?, directionIds?: uuid[], topicIds?: uuid[], tagIds?: uuid[] }` | 201 `Note` | 404 unknown link id |
| PATCH | /api/notes/:id | same, all optional, at least one key | 200 `Note` | 404 |
| DELETE | /api/notes/:id | — | 204 | 404; 409 note still has files (DB RESTRICT; filter maps P2003 already) |

List query (strictObject, all optional; numbers via z.coerce):
`search` (max 200; case-insensitive substring of title OR content),
`directionId` (uuid), `topicId` (uuid), `tagId` (uuid), `noteType`,
`sort` = `updatedAt | createdAt | title` (default `updatedAt`), `order` = `asc | desc`
(when absent: `desc` for the two dates, `asc` for title; title uses the database collation),
`page` int >= 1 (default 1), `pageSize` int 1..100 (default 20).
Ties are broken by id so pagination is stable.

## Resources
```ts
interface ResourceSummary {
  id: string; title: string; url: string | null; resourceType: ResourceType
  description: string | null  // full description (it is short)
  createdAt: string; updatedAt: string
  directions: DirectionRef[]; topics: TopicRef[]; tags: TagRef[]
  fileCount: number
}
type Resource = ResourceSummary
```
| Method | Path | Body / query | Success | Errors |
|---|---|---|---|---|
| GET | /api/resources | same query as notes, but `resourceType` instead of `noteType`; search matches title OR description OR url | 200 `Page<ResourceSummary>` | |
| GET | /api/resources/:id | — | 200 `Resource` | 404 |
| POST | /api/resources | `{ title: string(1..250), url?: string\|null, resourceType?, description?: string\|null (max 5000), directionIds?, topicIds?, tagIds? }` | 201 `Resource` | 400 bad url; 404 unknown link id |
| PATCH | /api/resources/:id | same, optional, at least one key | 200 `Resource` | 400; 404 |
| DELETE | /api/resources/:id | — | 204 | 404; 409 has files |

URL validation (backend): max 2048 chars, starts with `http://` or `https://` followed by a
non-slash character, contains no whitespace or control characters, must parse with
`new URL()`, protocol `http:` or `https:` only (reject `javascript:`, `data:`, `file:` ...),
must have a hostname. The URL is stored exactly as sent (no normalisation).
Frontend renders resource links with `rel="noopener noreferrer"` and `target="_blank"`, and
only if the protocol is http/https.

---------------------------------------------------------------------------
# Frontend wiring
- `services/api.ts` tagTypes: `['Direction', 'Topic', 'Note', 'Resource', 'Tag']`.
- `app/navigation.ts`: items of 8 fixed sections carry `directionSlug`. The `dsa` item does
  not: /dsa opens the DSA page (`features/dsa/DsaPage.tsx`), not DirectionPage
  ([dsa-api.md](dsa-api.md) section 10).
- Router: those 8 paths render `features/directions/DirectionPage.tsx` with the slug;
  `/notes` -> `features/notes/NotesPage.tsx`, `/resources` -> `features/resources/ResourcesPage.tsx`,
  `/settings` -> `features/settings/SettingsPage.tsx` (Tags management section for now).
  The sidebar does not change (SRS fixed order); /notes and /resources are reached from links.
- Stub components exist so the build passes before the real ones land:
  `features/notes/NotesPanel.tsx` (`{ directionId: string }`), `features/resources/ResourcesPanel.tsx`
  (`{ directionId: string }`), NotesPage, ResourcesPage, SettingsPage.
- DirectionPage has three tabs: Topics | Notes | Resources; Notes/Resources tabs render the panels.
