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
    'resource_files_file_size_check',
    -- Phase 4: uploads, file rows and the deletion outbox.
    'file_uploads_one_parent_check',
    'file_uploads_declared_size_check',
    'file_uploads_mime_type_check',
    'file_uploads_file_name_check',
    'file_uploads_pending_key_format_check',
    'file_uploads_completed_check',
    'note_files_mime_type_check',
    'note_files_file_name_check',
    'note_files_storage_key_format_check',
    'note_files_checksum_format_check',
    'resource_files_mime_type_check',
    'resource_files_file_name_check',
    'resource_files_storage_key_format_check',
    'resource_files_checksum_format_check',
    'storage_deletions_object_key_format_check',
    'storage_deletions_attempts_check',
    -- Phase 5: learning sessions and pauses.
    'learning_sessions_ended_after_started_check',
    'learning_sessions_duration_check',
    'learning_sessions_manual_shape_check',
    'learning_session_pauses_resumed_after_paused_check',
    -- Phase 6.2: DSA attempts.
    'dsa_problem_attempts_time_spent_check'
  ]) AS expected
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint c WHERE c.conname = expected AND c.contype = 'c'
  );

  -- Phase 6.2: problem titles are case-insensitive unique; at most one primary
  -- pattern per problem.
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'dsa_problems_title_lower_key'
      AND indexdef LIKE 'CREATE UNIQUE INDEX%'
      AND indexdef LIKE '%lower((title)::text)%'
  ) THEN
    missing := array_append(missing, 'dsa_problems_title_lower_key (unique lower(title))');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'dsa_pattern_problems_one_primary_key'
      AND indexdef LIKE 'CREATE UNIQUE INDEX%(problem_id)%'
      AND indexdef LIKE '%WHERE is_primary'
  ) THEN
    missing := array_append(missing, 'dsa_pattern_problems_one_primary_key (unique problem_id WHERE is_primary)');
  END IF;

  -- Phase 5: one open session, one open pause per session (partial unique
  -- indexes) and no overlapping sessions (exclusion constraint).
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'learning_sessions_one_open_key'
      AND indexdef LIKE 'CREATE UNIQUE INDEX%'
      AND indexdef LIKE '%WHERE (ended_at IS NULL)%'
  ) THEN
    missing := array_append(missing, 'learning_sessions_one_open_key (unique WHERE ended_at IS NULL)');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'learning_session_pauses_one_open_key'
      AND indexdef LIKE 'CREATE UNIQUE INDEX%(session_id)%'
      AND indexdef LIKE '%WHERE (resumed_at IS NULL)%'
  ) THEN
    missing := array_append(missing, 'learning_session_pauses_one_open_key (unique session_id WHERE resumed_at IS NULL)');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conname = 'learning_sessions_no_overlap_excl'
      AND c.contype = 'x'
      AND pg_get_constraintdef(c.oid) LIKE 'EXCLUDE USING gist (tstzrange(started_at, COALESCE(ended_at, %infinity%), %[)%) WITH &&)'
  ) THEN
    missing := array_append(missing, 'learning_sessions_no_overlap_excl (EXCLUDE gist tstzrange WITH &&)');
  END IF;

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
