/** The fixed direction whose root topics are the DSA patterns (migration 20261231100000_dsa). */
export const DSA_DIRECTION_SLUG = 'dsa';

/** Names of the database objects that the services recognise by name (see the migration). */
export const PROBLEM_TITLE_INDEX = 'dsa_problems_title_lower_key';
export const PATTERN_LINK_FK = 'dsa_pattern_problems_pattern_id_fkey';

/** A new attempt may be dated at most this far ahead of the clock (device clock drift). */
export const ATTEMPT_DRIFT_MS = 5 * 60 * 1000;
