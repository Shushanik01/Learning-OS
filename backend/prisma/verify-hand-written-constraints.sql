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
    'note_files_file_size_check',
    'resource_files_file_size_check'
  ]) AS expected
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint c WHERE c.conname = expected AND c.contype = 'c'
  );

  IF array_length(missing, 1) > 0 THEN
    RAISE EXCEPTION 'Hand-written constraints missing from the database: %',
      array_to_string(missing, ', ');
  END IF;
END
$$;
