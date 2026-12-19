import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LinksService } from './links.service.js';

// A tiny fake database: topic id -> direction id. Only what resolve() reads.
function fakeDb(topicDirections: Record<string, string>, knownDirections: string[] = [], knownTags: string[] = []) {
  return {
    topic: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => id in topicDirections).map((id) => ({ directionId: topicDirections[id] })),
    },
    learningDirection: {
      count: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => knownDirections.includes(id)).length,
    },
    tag: {
      count: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => knownTags.includes(id)).length,
    },
  } as unknown as PrismaService;
}

describe('LinksService.resolve (linking rule)', () => {
  const links = new LinksService();
  const db = fakeDb({ t1: 'd1', t2: 'd2' }, ['d1', 'd2', 'd3'], ['g1']);

  it('create: requested directions plus the directions of the topics', async () => {
    expect(await links.resolve(db, { directionIds: ['d3'], topicIds: ['t2'] })).toEqual({
      directionIds: ['d3', 'd2'],
      topicIds: ['t2'],
      tagIds: undefined,
    });
  });

  it('leaves the direction set alone when neither directions nor topics are sent', async () => {
    const result = await links.resolve(db, { tagIds: ['g1'] }, { directionIds: ['d1'], topicIds: ['t1'] });
    expect(result.directionIds).toBeUndefined();
    expect(result.topicIds).toBeUndefined();
  });

  it('only topicIds: current directions plus the new topics directions', async () => {
    const result = await links.resolve(db, { topicIds: ['t2'] }, { directionIds: ['d1'], topicIds: ['t1'] });
    expect(result.directionIds).toEqual(['d1', 'd2']);
  });

  it('only directionIds: keeps the directions of the topics that stay linked', async () => {
    const result = await links.resolve(db, { directionIds: ['d3'] }, { directionIds: ['d1'], topicIds: ['t1'] });
    expect(result.directionIds).toEqual(['d3', 'd1']);
    expect(result.topicIds).toBeUndefined();
  });

  it('directionIds [] and topicIds []: nothing is left linked', async () => {
    const result = await links.resolve(db, { directionIds: [], topicIds: [] }, { directionIds: ['d1'], topicIds: ['t1'] });
    expect(result.directionIds).toEqual([]);
  });

  it('answers 404 for an unknown topic, direction or tag', async () => {
    await expect(links.resolve(db, { topicIds: ['nope'] })).rejects.toBeInstanceOf(NotFoundException);
    await expect(links.resolve(db, { directionIds: ['nope'] })).rejects.toBeInstanceOf(NotFoundException);
    await expect(links.resolve(db, { tagIds: ['nope'] })).rejects.toBeInstanceOf(NotFoundException);
  });
});
