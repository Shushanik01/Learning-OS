import { buildLinkFilters, buildOrderBy, pageWindow, resolveOrder } from './list-query.js';
import { buildNoteWhere } from './notes.query.js';
import { NoteListQuerySchema } from './notes.schemas.js';
import { buildResourceWhere } from './resources.query.js';
import { ResourceListQuerySchema } from './resources.schemas.js';

const ID = '4f9d3c5e-2b1a-4c8d-9e7f-0a1b2c3d4e5f';

describe('resolveOrder / buildOrderBy', () => {
  it('defaults to newest first for dates and A-Z for title', () => {
    expect(resolveOrder('updatedAt', undefined)).toBe('desc');
    expect(resolveOrder('createdAt', undefined)).toBe('desc');
    expect(resolveOrder('title', undefined)).toBe('asc');
  });

  it('an explicit order wins', () => {
    expect(resolveOrder('title', 'desc')).toBe('desc');
    expect(resolveOrder('updatedAt', 'asc')).toBe('asc');
  });

  it('always ends with the id as tie-break', () => {
    expect(buildOrderBy('title', undefined)).toEqual([{ title: 'asc' }, { id: 'asc' }]);
    expect(buildOrderBy('createdAt', undefined)).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });
});

describe('pageWindow', () => {
  it('skips the pages before', () => {
    expect(pageWindow(1, 20)).toEqual({ skip: 0, take: 20 });
    expect(pageWindow(3, 25)).toEqual({ skip: 50, take: 25 });
  });
});

describe('buildLinkFilters', () => {
  it('is empty without filters', () => {
    expect(buildLinkFilters({})).toEqual({});
  });

  it('filters through the link tables', () => {
    expect(buildLinkFilters({ directionId: 'd', topicId: 't', tagId: 'g' })).toEqual({
      directions: { some: { directionId: 'd' } },
      topics: { some: { topicId: 't' } },
      tags: { some: { tagId: 'g' } },
    });
  });
});

describe('buildNoteWhere', () => {
  const parse = (query: object) => NoteListQuerySchema.parse(query);

  it('has no conditions for the default query', () => {
    expect(buildNoteWhere(parse({}))).toEqual({});
  });

  it('searches title OR content, case-insensitively', () => {
    expect(buildNoteWhere(parse({ search: 'Graph' }))).toEqual({
      OR: [
        { title: { contains: 'Graph', mode: 'insensitive' } },
        { content: { contains: 'Graph', mode: 'insensitive' } },
      ],
    });
  });

  it('ignores an empty search and combines the other filters', () => {
    expect(buildNoteWhere(parse({ search: '  ', noteType: 'TECHNICAL', tagId: ID }))).toEqual({
      noteType: 'TECHNICAL',
      tags: { some: { tagId: ID } },
    });
  });

  it('applies the list defaults', () => {
    expect(parse({})).toEqual({ sort: 'updatedAt', page: 1, pageSize: 20 });
  });

  it('refuses unknown keys, a bad id and a page size over 100', () => {
    expect(NoteListQuerySchema.safeParse({ nope: 1 }).success).toBe(false);
    expect(NoteListQuerySchema.safeParse({ directionId: 'x' }).success).toBe(false);
    expect(NoteListQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(NoteListQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(NoteListQuerySchema.safeParse({ resourceType: 'ARTICLE' }).success).toBe(false);
  });

  it('turns query strings into numbers', () => {
    expect(parse({ page: '2', pageSize: '50' })).toMatchObject({ page: 2, pageSize: 50 });
  });
});

describe('buildResourceWhere', () => {
  const parse = (query: object) => ResourceListQuerySchema.parse(query);

  it('searches title OR description OR url', () => {
    expect(buildResourceWhere(parse({ search: 'x', resourceType: 'VIDEO' }))).toEqual({
      resourceType: 'VIDEO',
      OR: [
        { title: { contains: 'x', mode: 'insensitive' } },
        { description: { contains: 'x', mode: 'insensitive' } },
        { url: { contains: 'x', mode: 'insensitive' } },
      ],
    });
  });

  it('does not accept noteType', () => {
    expect(ResourceListQuerySchema.safeParse({ noteType: 'GENERAL' }).success).toBe(false);
  });
});
