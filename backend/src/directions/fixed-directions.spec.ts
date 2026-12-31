import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXED_DIRECTIONS, SLUG_PATTERN } from './fixed-directions.js';

const MIGRATIONS = join(import.meta.dirname, '../../prisma/migrations');

// The migrations that insert fixed directions, in the order they ran.
const SEEDING_MIGRATIONS = [
  '20261218120000_direction_slugs_topic_cycle_guard',
  '20261231100000_dsa',
];

/**
 * The (name, slug) pairs that the migrations' INSERT INTO "learning_directions" statements
 * create, in order. Only that statement is read: other INSERTs of a migration (topics, ...)
 * must not be mistaken for directions.
 */
function seededByMigrations(): { name: string; slug: string }[] {
  return SEEDING_MIGRATIONS.flatMap((migration) => {
    const sql = readFileSync(join(MIGRATIONS, migration, 'migration.sql'), 'utf8');
    const start = sql.indexOf('INSERT INTO "learning_directions"');
    const end = sql.indexOf(';', start);
    if (start < 0 || end < 0) throw new Error(`Direction INSERT not found in ${migration}`);
    const statement = sql.slice(start, end);
    return [...statement.matchAll(/\('([^']+)',\s*'([^']+)',\s*(?:CURRENT_TIMESTAMP|now\(\))\)/g)].map(
      ([, name, slug]) => ({ name, slug }),
    );
  });
}

describe('FIXED_DIRECTIONS', () => {
  // The list exists twice (SQL seed and this constant); this test keeps them equal.
  it('matches the rows the migrations insert', () => {
    // The dsa migration came later but its section sits after cs-fundamentals in the sidebar,
    // so compare as sets of pairs, then check the order of the constant on its own.
    const seeded = seededByMigrations();
    const bySlug = (list: { name: string; slug: string }[]) =>
      [...list].sort((a, b) => a.slug.localeCompare(b.slug));
    expect(bySlug(seeded)).toEqual(bySlug(FIXED_DIRECTIONS.map(({ name, slug }) => ({ name, slug }))));
  });

  it('has nine unique, well-formed slugs and unique names', () => {
    const slugs = FIXED_DIRECTIONS.map((d) => d.slug);
    expect(slugs).toHaveLength(9);
    expect(new Set(slugs).size).toBe(9);
    expect(new Set(FIXED_DIRECTIONS.map((d) => d.name)).size).toBe(9);
    for (const slug of slugs) expect(slug).toMatch(SLUG_PATTERN);
  });

  it('puts dsa right after cs-fundamentals (the sidebar order)', () => {
    const slugs = FIXED_DIRECTIONS.map((d) => d.slug);
    expect(slugs.indexOf('dsa')).toBe(slugs.indexOf('cs-fundamentals') + 1);
  });
});
