import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXED_DIRECTIONS } from '../../src/directions/fixed-directions.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { createPrismaService, errorOf, truncateAll } from './helpers.js';

// The database-level guards of the Phase 2 migration, tested directly in SQL
// (the API never lets these situations happen, so API tests cannot reach them).

const MIGRATION = join(
  import.meta.dirname,
  '../../prisma/migrations/20261218120000_direction_slugs_topic_cycle_guard/migration.sql',
);

/** The migration's seed statement, exactly as it is in the file. */
function seedStatement(): string {
  const sql = readFileSync(MIGRATION, 'utf8');
  const start = sql.indexOf('INSERT INTO "learning_directions"');
  const end = sql.indexOf(';', start);
  if (start < 0 || end < 0) throw new Error('Seed INSERT not found in the migration');
  return sql.slice(start, end + 1);
}

describe('Phase 2 database guards', () => {
  let prisma: PrismaService;

  beforeAll(() => {
    prisma = createPrismaService();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('fixed directions seed', () => {
    it('creates the eight fixed directions and can run again without duplicates', async () => {
      // `dsa` is the ninth: it comes from the later DSA migration (see dsa.db-spec.ts).
      const phase2 = FIXED_DIRECTIONS.filter((d) => d.slug !== 'dsa');
      // A fixed string from the repository, not user input.
      await prisma.$executeRawUnsafe(seedStatement());
      await prisma.$executeRawUnsafe(seedStatement());

      const rows = await prisma.learningDirection.findMany({ select: { slug: true, name: true } });
      expect(rows).toHaveLength(8);
      expect(new Map(rows.map((r) => [r.slug, r.name]))).toEqual(
        new Map(phase2.map((d) => [d.slug, d.name])),
      );
    });

    it('gives an existing direction with the same name its slug instead of failing', async () => {
      const existing = await prisma.learningDirection.create({ data: { name: 'Mathematics' } });

      await prisma.$executeRawUnsafe(seedStatement());

      const math = await prisma.learningDirection.findUniqueOrThrow({ where: { slug: 'mathematics' } });
      expect(math.id).toBe(existing.id);
    });
  });

  describe('slug format CHECK', () => {
    it.each(['Bad Slug', 'UPPER', 'double--hyphen', '-leading', 'trailing-'])('refuses "%s"', async (slug) => {
      const error = await errorOf(prisma.learningDirection.create({ data: { name: `D ${slug}`, slug } }));
      expect(String(error)).toMatch(/learning_directions_slug_format_check/);
    });

    it('accepts lower-case words joined by single hyphens', async () => {
      await prisma.learningDirection.create({ data: { name: 'D', slug: 'web-3-basics' } });
    });
  });

  describe('topics_prevent_cycle trigger', () => {
    /** Root A > B > C in one direction. */
    async function chain() {
      const direction = await prisma.learningDirection.create({ data: { name: 'D' } });
      const a = await prisma.topic.create({ data: { directionId: direction.id, name: 'A' } });
      const b = await prisma.topic.create({ data: { directionId: direction.id, name: 'B', parentTopicId: a.id } });
      const c = await prisma.topic.create({ data: { directionId: direction.id, name: 'C', parentTopicId: b.id } });
      return { a, b, c };
    }

    it('refuses to move a topic below its grandchild, even when the backend is bypassed', async () => {
      const { a, c } = await chain();

      const error = await errorOf(
        prisma.$executeRaw`UPDATE topics SET parent_topic_id = ${c.id}::uuid WHERE id = ${a.id}::uuid`,
      );
      expect(String(error)).toMatch(/cannot be moved below its own descendant/);
      const unchanged = await prisma.topic.findUniqueOrThrow({ where: { id: a.id } });
      expect(unchanged.parentTopicId).toBeNull();
    });

    it('refuses a direct child as the new parent', async () => {
      const { a, b } = await chain();

      const error = await errorOf(
        prisma.$executeRaw`UPDATE topics SET parent_topic_id = ${b.id}::uuid WHERE id = ${a.id}::uuid`,
      );
      expect(String(error)).toMatch(/cannot be moved below its own descendant/);
    });

    it('allows moves that keep the hierarchy a tree', async () => {
      const { a, c } = await chain();

      // C goes to the top level, then A goes below C: no cycle.
      await prisma.topic.update({ where: { id: c.id }, data: { parentTopicId: null } });
      await prisma.topic.update({ where: { id: a.id }, data: { parentTopicId: c.id } });

      const moved = await prisma.topic.findUniqueOrThrow({ where: { id: a.id } });
      expect(moved.parentTopicId).toBe(c.id);
    });
  });
});
