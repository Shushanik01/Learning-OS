import { readFileSync } from 'node:fs';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { createPrismaService, seedFixedDirections, truncateAll } from './helpers.js';

/**
 * Phase 6.1: the roadmap seed migration. The migration ran once when the test
 * database was migrated, but truncateAll() empties every table, so each test
 * runs the migration file again on a known state. That also proves the file
 * can run twice, which is what makes it safe on a database that already has
 * topics.
 */
const SEED_SQL = readFileSync(
  new URL('../../prisma/migrations/20261228100000_seed_learning_roadmaps/migration.sql', import.meta.url),
  'utf8',
);

// The group lists of the SRS, in SRS order (9.3, 9.4, 9.5, Cyber Security addendum 2).
const EXPECTED_GROUPS: Record<string, string[]> = {
  'cs-fundamentals': [
    'Computer Architecture & Organization',
    'Operating Systems',
    'Computer Networking',
    'Memory Management & Computer Memory',
    'Concurrency, Parallelism & Synchronization',
    'Programming Languages, Paradigms & Language Internals',
    'Data Structures, Algorithms & Computational Complexity — Theory',
    'Distributed Computing Fundamentals',
    'Computer Security & Cryptography Fundamentals',
  ],
  mathematics: [
    'Arithmetic & Number Systems',
    'Algebra',
    'Functions & Graphs',
    'Discrete Mathematics',
    'Probability',
    'Statistics & Data Analysis',
    'Linear Algebra',
    'Calculus',
    'Optimization & Numerical Methods',
  ],
  'computational-thinking': [
    'Problem-Solving Fundamentals',
    'Abstraction & Modeling',
    'Pattern Recognition',
    'Algorithmic Thinking',
    'Data & State Reasoning',
    'Logical Reasoning & Decision-Making',
    'Complexity & Trade-off Thinking',
    'Debugging & Analytical Thinking',
    'Advanced Problem-Solving',
    'Computational Thinking in Backend Engineering',
  ],
  'cyber-security': [
    'Networking & Security Fundamentals',
    'Linux & Operating System Security',
    'Web Application Security',
    'OWASP Top 10',
    'Authentication & Authorization Security',
    'Cryptography',
    'Network Security',
    'Cloud Security',
    'Secure Software Development',
    'Threat Modeling & Risk Assessment',
    'Security Testing & Vulnerability Assessment',
    'Incident Response & Digital Forensics',
  ],
};

const LEVELS = [
  { name: 'Foundation', difficulty: 'BEGINNER' },
  { name: 'Intermediate', difficulty: 'INTERMEDIATE' },
  { name: 'Advanced', difficulty: 'ADVANCED' },
  { name: 'Advanced / Senior', difficulty: 'ADVANCED' },
] as const;

describe('Roadmap seed migration (Phase 6.1)', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    prisma = createPrismaService();
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    await seedFixedDirections(prisma);
  });

  const seed = () => prisma.$executeRawUnsafe(SEED_SQL);
  const directionId = async (slug: string) =>
    (await prisma.learningDirection.findUniqueOrThrow({ where: { slug } })).id;
  const topicsOf = async (slug: string) =>
    prisma.topic.findMany({
      where: { directionId: await directionId(slug) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });

  it('gives each of the four directions its SRS groups, in SRS order', async () => {
    await seed();
    for (const [slug, groups] of Object.entries(EXPECTED_GROUPS)) {
      const roots = (await topicsOf(slug)).filter((t) => t.parentTopicId === null);
      expect(roots.map((t) => t.name)).toEqual(groups);
      // Groups carry no difficulty: they span all four levels.
      expect(roots.every((t) => t.difficulty === null)).toBe(true);
    }
  });

  it('gives every group the four levels in order, each with 3-6 subtopics of the level difficulty', async () => {
    await seed();
    for (const slug of Object.keys(EXPECTED_GROUPS)) {
      const topics = await topicsOf(slug);
      const childrenOf = (id: string) => topics.filter((t) => t.parentTopicId === id);
      for (const group of topics.filter((t) => t.parentTopicId === null)) {
        const levels = childrenOf(group.id);
        expect(levels.map((l) => [l.name, l.difficulty])).toEqual(LEVELS.map((l) => [l.name, l.difficulty]));
        for (const level of levels) {
          const leaves = childrenOf(level.id);
          expect(leaves.length).toBeGreaterThanOrEqual(3);
          expect(leaves.length).toBeLessThanOrEqual(6);
          expect(leaves.every((leaf) => leaf.difficulty === level.difficulty)).toBe(true);
          // Subtopics are leaves (they have no children) and start not started.
          expect(leaves.every((leaf) => childrenOf(leaf.id).length === 0)).toBe(true);
          expect(leaves.every((leaf) => leaf.status === 'NOT_STARTED')).toBe(true);
          // Sibling order is 0, 1, 2, ... in the order the roadmap lists them.
          expect(leaves.map((leaf) => leaf.sortOrder)).toEqual(leaves.map((_, index) => index));
        }
      }
    }
  });

  it('seeds 841 topics in total and leaves the other directions empty', async () => {
    await seed();
    const seeded = await prisma.topic.count({
      where: { direction: { slug: { in: Object.keys(EXPECTED_GROUPS) } } },
    });
    expect(seeded).toBe(841);
    // System Design, AI Engineering, Cloud & DevOps, Software Engineering: the user builds them.
    expect(await prisma.topic.count({ where: { direction: { slug: { notIn: Object.keys(EXPECTED_GROUPS) } } } })).toBe(0);
  });

  it('changes nothing when it runs a second time', async () => {
    await seed();
    const before = await prisma.topic.findMany({ orderBy: { id: 'asc' } });
    await seed();
    const after = await prisma.topic.findMany({ orderBy: { id: 'asc' } });
    expect(after).toEqual(before);
  });

  it('reuses a topic the user already has and appends new groups after existing roots', async () => {
    const cs = await directionId('cs-fundamentals');
    const own = await prisma.topic.create({
      data: { directionId: cs, name: 'Operating Systems', sortOrder: 0, status: 'IN_PROGRESS' },
    });
    await prisma.topic.create({ data: { directionId: cs, name: 'My own topic', sortOrder: 1 } });

    await seed();

    const roots = (await topicsOf('cs-fundamentals')).filter((t) => t.parentTopicId === null);
    // The existing "Operating Systems" is reused (same id, status kept), not duplicated.
    const os = roots.filter((t) => t.name === 'Operating Systems');
    expect(os).toHaveLength(1);
    expect(os[0]).toMatchObject({ id: own.id, status: 'IN_PROGRESS', sortOrder: 0 });
    expect(await prisma.topic.count({ where: { parentTopicId: own.id } })).toBe(4);
    // The user's own topic stays; the new groups come after the existing roots.
    expect(roots.map((t) => t.name).slice(0, 3)).toEqual([
      'Operating Systems',
      'My own topic',
      'Computer Architecture & Organization',
    ]);
    expect(roots).toHaveLength(10);
  });

  it('skips a direction that does not exist instead of failing', async () => {
    await prisma.learningDirection.delete({ where: { slug: 'mathematics' } });
    await expect(seed()).resolves.toBeDefined();
    expect((await topicsOf('cyber-security')).length).toBe(252);
  });
});
