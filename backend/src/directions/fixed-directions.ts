/**
 * One learning direction per learning section of the sidebar (SRS, "Sidebar ---
 * Updated Order"). The rows are created by the migrations
 * 20261218120000_direction_slugs_topic_cycle_guard (the first eight) and
 * 20261231100000_dsa (dsa); keep this list in step with them. A direction with a slug is "fixed": it cannot be renamed or deleted.
 * The order here is the order of GET /api/learning-directions.
 */
export const FIXED_DIRECTIONS = [
  { slug: 'software-engineering', name: 'Software Engineering' },
  { slug: 'ai-engineering', name: 'AI Engineering' },
  { slug: 'cloud-devops', name: 'Cloud & DevOps' },
  { slug: 'system-design', name: 'System Design' },
  { slug: 'cs-fundamentals', name: 'CS Fundamentals' },
  { slug: 'dsa', name: 'Data Structures & Algorithms' },
  { slug: 'cyber-security', name: 'Cyber Security' },
  { slug: 'mathematics', name: 'Mathematics' },
  { slug: 'computational-thinking', name: 'Computational Thinking' },
] as const;

export type FixedDirectionSlug = (typeof FIXED_DIRECTIONS)[number]['slug'];

/** Same rule as the CHECK constraint learning_directions_slug_format_check. */
export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
