-- Fails (non-zero exit with psql -v ON_ERROR_STOP=1) if a database object that
-- exists only in hand-written migration SQL is missing or was weakened.
--
-- Prisma cannot see these, so `prisma migrate diff` stays silent when they
-- are dropped or replaced. Run after `prisma migrate deploy` (CI does).
DO $$
DECLARE
  missing text[] := ARRAY[]::text[];
BEGIN
  -- Sibling topic names are unique, including root topics (parent NULL).
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'topics_sibling_name_key'
      AND indexdef LIKE '%NULLS NOT DISTINCT%'
  ) THEN
    missing := array_append(missing, 'topics_sibling_name_key (NULLS NOT DISTINCT)');
  END IF;

  -- Tag names are case-insensitive unique.
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'tags_name_lower_key'
      AND indexdef LIKE '%lower(%'
      AND indexdef LIKE 'CREATE UNIQUE INDEX%'
  ) THEN
    missing := array_append(missing, 'tags_name_lower_key (unique lower(name))');
  END IF;

  -- CHECK constraints.
  SELECT missing || COALESCE(array_agg(expected), ARRAY[]::text[])
    INTO missing
  FROM unnest(ARRAY[
    'learning_directions_color_hex_check',
    'tags_color_hex_check',
    'topics_not_own_parent_check',
    'learning_directions_slug_format_check',
    'note_files_file_size_check',
    'resource_files_file_size_check'
  ]) AS expected
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint c WHERE c.conname = expected AND c.contype = 'c'
  );

  -- Topic hierarchy cycles are refused by a trigger (SRS 3.2). Its definition
  -- is compared too, so a weakened trigger (other timing, event or function)
  -- fails here; test/db/hierarchy-guards.db-spec.ts checks that it works.
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relname = 'topics'
      AND t.tgname = 'topics_prevent_cycle'
      AND NOT t.tgisinternal
      AND t.tgenabled <> 'D'
      AND pg_get_triggerdef(t.oid) LIKE
        '%BEFORE UPDATE OF parent_topic_id ON public.topics FOR EACH ROW%EXECUTE FUNCTION topics_prevent_cycle()'
  ) THEN
    missing := array_append(missing, 'topics_prevent_cycle (trigger on topics)');
  END IF;

  IF array_length(missing, 1) > 0 THEN
    RAISE EXCEPTION 'Hand-written constraints missing from the database: %',
      array_to_string(missing, ', ');
  END IF;
END
$$;
