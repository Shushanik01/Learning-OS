-- Phase 2: fixed learning directions (one per sidebar section) and a database
-- guard against topic hierarchy cycles.

-- AlterTable
ALTER TABLE "learning_directions" ADD COLUMN "slug" VARCHAR(60);

-- CreateIndex
CREATE UNIQUE INDEX "learning_directions_slug_key" ON "learning_directions"("slug");

-- ---------------------------------------------------------------------------
-- Hand-written parts that Prisma cannot express. Checked by
-- prisma/verify-hand-written-constraints.sql.
-- ---------------------------------------------------------------------------

-- Lower-case words joined by single hyphens, e.g. "cloud-devops".
ALTER TABLE "learning_directions"
  ADD CONSTRAINT "learning_directions_slug_format_check"
  CHECK ("slug" IS NULL OR "slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');

-- The eight fixed directions, one per learning section of the sidebar (SRS,
-- "Sidebar --- Updated Order"). The backend finds them by slug and refuses to
-- rename or delete them. Keep in step with src/directions/fixed-directions.ts.
-- ON CONFLICT: a direction that already has the name only gets the slug.
INSERT INTO "learning_directions" ("name", "slug", "updated_at") VALUES
  ('Software Engineering',   'software-engineering',   CURRENT_TIMESTAMP),
  ('AI Engineering',         'ai-engineering',         CURRENT_TIMESTAMP),
  ('Cloud & DevOps',         'cloud-devops',           CURRENT_TIMESTAMP),
  ('System Design',          'system-design',          CURRENT_TIMESTAMP),
  ('CS Fundamentals',        'cs-fundamentals',        CURRENT_TIMESTAMP),
  ('Cyber Security',         'cyber-security',         CURRENT_TIMESTAMP),
  ('Mathematics',            'mathematics',            CURRENT_TIMESTAMP),
  ('Computational Thinking', 'computational-thinking', CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO UPDATE SET "slug" = EXCLUDED."slug";

-- A topic must never end up below one of its own descendants (SRS 3.2). The
-- CHECK topics_not_own_parent_check covers the direct case; this trigger walks
-- up from the new parent and refuses the change if it meets the topic itself.
-- The backend checks first (with the direction row locked) and answers 409;
-- the trigger is the last line of defence for anything that bypasses it.
-- Only UPDATE needs it: a newly inserted row has no descendants yet.
CREATE FUNCTION "topics_prevent_cycle"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ancestor uuid := NEW."parent_topic_id";
  steps integer := 0;
BEGIN
  WHILE ancestor IS NOT NULL LOOP
    IF ancestor = NEW."id" THEN
      RAISE EXCEPTION 'Topic % cannot be moved below its own descendant', NEW."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'topics_no_cycle';
    END IF;
    steps := steps + 1;
    IF steps > 10000 THEN
      RAISE EXCEPTION 'Topic hierarchy is too deep or already contains a cycle'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'topics_no_cycle';
    END IF;
    SELECT "parent_topic_id" INTO ancestor FROM "topics" WHERE "id" = ancestor;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "topics_prevent_cycle"
  BEFORE UPDATE OF "parent_topic_id" ON "topics"
  FOR EACH ROW
  WHEN (NEW."parent_topic_id" IS NOT NULL)
  EXECUTE FUNCTION "topics_prevent_cycle"();
