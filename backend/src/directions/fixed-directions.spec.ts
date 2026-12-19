import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXED_DIRECTIONS, SLUG_PATTERN } from './fixed-directions.js';

const MIGRATION = join(
  import.meta.dirname,
  '../../prisma/migrations/20261218120000_direction_slugs_topic_cycle_guard/migration.sql',
);

/** The (name, slug) pairs that the migration's INSERT creates. */
function seededByMigration(): { name: string; slug: string }[] {
  const sql = readFileSync(MIGRATION, 'utf8');
  return [...sql.matchAll(/\('([^']+)',\s*'([^']+)',\s*CURRENT_TIMESTAMP\)/g)].map(
    ([, name, slug]) => ({ name, slug }),
  );
}

describe('FIXED_DIRECTIONS', () => {
  // The list exists twice (SQL seed and this constant); this test keeps them equal.
  it('matches the rows the migration inserts, in the same order', () => {
    expect(seededByMigration()).toEqual(FIXED_DIRECTIONS.map(({ name, slug }) => ({ name, slug })));
  });

  it('has eight unique, well-formed slugs and unique names', () => {
    const slugs = FIXED_DIRECTIONS.map((d) => d.slug);
    expect(slugs).toHaveLength(8);
    expect(new Set(slugs).size).toBe(8);
    expect(new Set(FIXED_DIRECTIONS.map((d) => d.name)).size).toBe(8);
    for (const slug of slugs) expect(slug).toMatch(SLUG_PATTERN);
  });
});
