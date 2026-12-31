-- Phase 6.2: Data Structures & Algorithms (SRS section 6; docs/architecture/dsa-api.md).
--
-- Pattern-first: a problem belongs to one or more patterns, exactly one of them
-- primary. A pattern IS a topic of the new fixed direction "dsa" (its name,
-- description and order live on the topic), so learning sessions, notes and
-- resources can link to a pattern like to any other topic.

-- CreateEnum
CREATE TYPE "dsa_problem_difficulty" AS ENUM ('EASY', 'MEDIUM', 'HARD');
-- CreateEnum
CREATE TYPE "dsa_problem_status" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'SOLVED', 'REVIEW');
-- CreateEnum
CREATE TYPE "dsa_attempt_result" AS ENUM ('FAILED', 'SOLVED');
-- CreateTable
CREATE TABLE "dsa_patterns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "topic_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "dsa_patterns_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "dsa_problems" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" VARCHAR(250) NOT NULL,
    "description" TEXT,
    "difficulty" "dsa_problem_difficulty" NOT NULL,
    "status" "dsa_problem_status" NOT NULL DEFAULT 'NOT_STARTED',
    "platform" VARCHAR(50),
    "problem_url" VARCHAR(2048),
    "solution_url" VARCHAR(2048),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "dsa_problems_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "dsa_pattern_problems" (
    "pattern_id" UUID NOT NULL,
    "problem_id" UUID NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "dsa_pattern_problems_pkey" PRIMARY KEY ("pattern_id","problem_id")
);
-- CreateTable
CREATE TABLE "dsa_problem_attempts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "problem_id" UUID NOT NULL,
    "result" "dsa_attempt_result" NOT NULL,
    "time_spent_seconds" BIGINT,
    "approach_notes" TEXT,
    "mistakes" TEXT,
    "solution_notes" TEXT,
    "attempted_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "dsa_problem_attempts_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE UNIQUE INDEX "dsa_patterns_topic_id_key" ON "dsa_patterns"("topic_id");
-- CreateIndex
CREATE INDEX "dsa_problems_status_idx" ON "dsa_problems"("status");
-- CreateIndex
CREATE INDEX "dsa_problems_difficulty_idx" ON "dsa_problems"("difficulty");
-- CreateIndex
CREATE INDEX "dsa_pattern_problems_problem_id_idx" ON "dsa_pattern_problems"("problem_id");
-- CreateIndex
CREATE INDEX "dsa_problem_attempts_problem_id_attempted_at_idx" ON "dsa_problem_attempts"("problem_id", "attempted_at");
-- AddForeignKey
ALTER TABLE "dsa_patterns" ADD CONSTRAINT "dsa_patterns_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "dsa_pattern_problems" ADD CONSTRAINT "dsa_pattern_problems_pattern_id_fkey" FOREIGN KEY ("pattern_id") REFERENCES "dsa_patterns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "dsa_pattern_problems" ADD CONSTRAINT "dsa_pattern_problems_problem_id_fkey" FOREIGN KEY ("problem_id") REFERENCES "dsa_problems"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "dsa_problem_attempts" ADD CONSTRAINT "dsa_problem_attempts_problem_id_fkey" FOREIGN KEY ("problem_id") REFERENCES "dsa_problems"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written: Prisma cannot express these, so `prisma migrate diff` does not
-- see them. prisma/verify-hand-written-constraints.sql checks that they exist.
-- ---------------------------------------------------------------------------

-- The same problem is not added twice (progress counts unique problems).
CREATE UNIQUE INDEX "dsa_problems_title_lower_key" ON "dsa_problems" (lower("title"));

-- At most one primary pattern per problem. "At least one" is the service's job.
CREATE UNIQUE INDEX "dsa_pattern_problems_one_primary_key"
  ON "dsa_pattern_problems" ("problem_id") WHERE "is_primary";

-- Time spent on one attempt: 1 second to 24 hours, or unknown.
ALTER TABLE "dsa_problem_attempts"
  ADD CONSTRAINT "dsa_problem_attempts_time_spent_check"
  CHECK ("time_spent_seconds" IS NULL OR "time_spent_seconds" BETWEEN 1 AND 86400);

-- ---------------------------------------------------------------------------
-- The fixed direction behind the "Data Structures & Algorithms" sidebar section.
-- Keep in step with src/directions/fixed-directions.ts. ON CONFLICT: a direction
-- that already has the name only gets the slug.
-- ---------------------------------------------------------------------------
INSERT INTO "learning_directions" ("name", "slug", "updated_at")
VALUES ('Data Structures & Algorithms', 'dsa', now())
ON CONFLICT ("name") DO UPDATE SET "slug" = EXCLUDED."slug";

-- ---------------------------------------------------------------------------
-- The 14 starting patterns of SRS section 6, as root topics of "dsa". The list is
-- not closed: the user adds, renames, reorders and deletes patterns. Safe to run
-- twice: an existing root topic with the same name is reused, not duplicated.
-- ---------------------------------------------------------------------------
DO $seed$
DECLARE
  dir_id uuid;
  base   integer;
  p      record;
  t_id   uuid;
BEGIN
  SELECT id INTO dir_id FROM learning_directions WHERE slug = 'dsa';
  SELECT COALESCE(MAX(sort_order) + 1, 0) INTO base
    FROM topics WHERE direction_id = dir_id AND parent_topic_id IS NULL;

  FOR p IN
    SELECT * FROM (VALUES
      (0,  'Arrays & Hashing',      'Count, group and look up values in constant time with hash maps and sets; prefix sums.'),
      (1,  'Two Pointers',          'Two indexes that move toward each other, or in the same direction, over a sorted array or a string.'),
      (2,  'Sliding Window',        'A window over a contiguous range that grows and shrinks to keep a condition true.'),
      (3,  'Binary Search',         'Halve a sorted range, or the range of possible answers, at every step.'),
      (4,  'Stack',                 'Last in, first out: matching brackets, monotonic stacks, evaluating expressions.'),
      (5,  'Linked List',           'Pointer work: reversing, fast and slow pointers, merging, dummy heads.'),
      (6,  'Trees',                 'Recursive depth-first and level-order traversal of binary trees and binary search trees.'),
      (7,  'Heap / Priority Queue', 'Always take the smallest or largest item next: top-k, merging sorted lists, scheduling.'),
      (8,  'Backtracking',          'Build candidates step by step and undo choices: subsets, permutations, combinations.'),
      (9,  'Graphs',                'Breadth-first and depth-first search, topological sort, union-find and shortest paths.'),
      (10, 'Dynamic Programming',   'Split a problem into overlapping subproblems and reuse their answers.'),
      (11, 'Greedy',                'Take the locally best choice when it provably leads to the best overall answer.'),
      (12, 'Intervals',             'Sort by start or end, then merge, insert or count overlapping ranges.'),
      (13, 'Tries',                 'A prefix tree for fast word and prefix lookups.')
    ) AS v(pos, name, description)
    ORDER BY pos
  LOOP
    t_id := NULL;
    INSERT INTO topics (direction_id, parent_topic_id, name, description, sort_order, updated_at)
    VALUES (dir_id, NULL, p.name, p.description, base + p.pos, now())
    ON CONFLICT (direction_id, parent_topic_id, name) DO NOTHING
    RETURNING id INTO t_id;

    IF t_id IS NULL THEN
      SELECT id INTO t_id FROM topics
        WHERE direction_id = dir_id AND parent_topic_id IS NULL AND name = p.name;
    END IF;

    INSERT INTO dsa_patterns (topic_id, updated_at) VALUES (t_id, now())
    ON CONFLICT (topic_id) DO NOTHING;
  END LOOP;
END
$seed$;
