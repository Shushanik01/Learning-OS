import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { AuthGuard } from '../../src/auth/auth.guard.js';
import { configureHttp, finalizeHttp } from '../../src/config/http.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { createPrismaService, truncateAll } from './helpers.js';

describe('Notes, resources and tags on the real database', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      // These tests are about the library routes, not about signing in.
      .overrideProvider(AuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleFixture.createNestApplication();
    configureHttp(app, { appOrigin: 'http://localhost:5173' });
    await app.init();
    finalizeHttp(app);
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => truncateAll(prisma));

  // Directions and topics normally come from the directions routes; here we insert them directly.
  const direction = (name: string, extra: { color?: string } = {}) =>
    prisma.learningDirection.create({ data: { name, ...extra } });
  const topic = (directionId: string, name: string) =>
    prisma.topic.create({ data: { directionId, name } });
  const tag = (name: string) => prisma.tag.create({ data: { name } });

  const names = (rows: { name: string }[]) => rows.map((row) => row.name);
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id).sort();
  const titlesOf = (body: { items: { title: string }[] }) => body.items.map((item) => item.title);

  // The database enforces the key shapes (Phase 4 migration): storage_name = id + extension.
  const fileColumns = () => {
    const id = randomUUID();
    return {
      id,
      fileName: 'a.pdf',
      storageName: `${id}.pdf`,
      filePath: `files/${id}.pdf`,
      mimeType: 'application/pdf',
      fileSize: 10n,
    };
  };
  const addNoteFile = (noteId: string) => prisma.noteFile.create({ data: { noteId, ...fileColumns() } });
  const addResourceFile = (resourceId: string) =>
    prisma.resourceFile.create({ data: { resourceId, ...fileColumns() } });

  // ---------------------------------------------------------------- tags
  describe('tags', () => {
    it('creates, lists, patches and deletes a tag', async () => {
      const created = await http().post('/api/tags').send({ name: '  Python  ', color: '#A1B2C3' }).expect(201);
      expect(created.body).toMatchObject({
        name: 'Python',
        color: '#A1B2C3',
        noteCount: 0,
        resourceCount: 0,
      });
      expect(created.body.createdAt).toEqual(expect.any(String));

      const patched = await http().patch(`/api/tags/${created.body.id}`).send({ color: null }).expect(200);
      expect(patched.body).toMatchObject({ id: created.body.id, name: 'Python', color: null });

      const renamed = await http().patch(`/api/tags/${created.body.id}`).send({ name: 'Python 3' }).expect(200);
      expect(renamed.body.name).toBe('Python 3');

      const list = await http().get('/api/tags').expect(200);
      expect(names(list.body)).toEqual(['Python 3']);

      await http().delete(`/api/tags/${created.body.id}`).expect(204);
      expect((await http().get('/api/tags').expect(200)).body).toEqual([]);
    });

    it('treats names that differ only by letter case as duplicates (409)', async () => {
      await http().post('/api/tags').send({ name: 'Python' }).expect(201);

      const same = await http().post('/api/tags').send({ name: 'python' }).expect(409);
      expect(same.body).toMatchObject({ statusCode: 409, code: 'CONFLICT' });
      expect(same.body.message).toMatch(/already exists/);
      await http().post('/api/tags').send({ name: 'PYTHON' }).expect(409);
      expect(await prisma.tag.count()).toBe(1);
    });

    it('answers 409 when a rename collides, but lets a tag change its own letter case', async () => {
      const a = (await http().post('/api/tags').send({ name: 'alpha' }).expect(201)).body;
      await http().post('/api/tags').send({ name: 'Beta' }).expect(201);

      await http().patch(`/api/tags/${a.id}`).send({ name: 'BETA' }).expect(409);
      const recased = await http().patch(`/api/tags/${a.id}`).send({ name: 'Alpha' }).expect(200);
      expect(recased.body.name).toBe('Alpha');
    });

    it('answers 404 for an unknown tag', async () => {
      const id = randomUUID();
      await http().patch(`/api/tags/${id}`).send({ name: 'x' }).expect(404);
      await http().delete(`/api/tags/${id}`).expect(404);
    });

    it('sorts by lower(name) and searches case-insensitively', async () => {
      for (const name of ['banana', 'Apple', 'cherry', 'Banjo']) await tag(name);

      const all = await http().get('/api/tags').expect(200);
      expect(names(all.body)).toEqual(['Apple', 'banana', 'Banjo', 'cherry']);

      const found = await http().get('/api/tags').query({ search: 'AN' }).expect(200);
      expect(names(found.body)).toEqual(['banana', 'Banjo']);
    });

    it('does not treat % and _ in the search as wildcards', async () => {
      for (const name of ['100%', 'a_b', 'axb', 'plain']) await tag(name);

      expect(names((await http().get('/api/tags').query({ search: '%' })).body)).toEqual(['100%']);
      expect(names((await http().get('/api/tags').query({ search: '_' })).body)).toEqual(['a_b']);
    });

    it('counts notes and resources, and deleting a tag removes only the links', async () => {
      const python = await tag('python');
      const n1 = await prisma.note.create({ data: { title: 'N1', tags: { create: { tagId: python.id } } } });
      await prisma.note.create({ data: { title: 'N2', tags: { create: { tagId: python.id } } } });
      await prisma.resource.create({ data: { title: 'R1', tags: { create: { tagId: python.id } } } });

      const list = await http().get('/api/tags').expect(200);
      expect(list.body[0]).toMatchObject({ noteCount: 2, resourceCount: 1 });

      await http().delete(`/api/tags/${python.id}`).expect(204);
      expect(await prisma.note.count()).toBe(2);
      expect(await prisma.resource.count()).toBe(1);
      expect(await prisma.noteTag.count()).toBe(0);
      expect(await prisma.resourceTag.count()).toBe(0);
      const note = await http().get(`/api/notes/${n1.id}`).expect(200);
      expect(note.body.tags).toEqual([]);
    });

    it('validates input (400)', async () => {
      await http().post('/api/tags').send({ name: '   ' }).expect(400);
      await http().post('/api/tags').send({ name: 'x'.repeat(101) }).expect(400);
      await http().post('/api/tags').send({ name: 'ok', color: 'red' }).expect(400);
      await http().post('/api/tags').send({ name: 'ok', extra: 1 }).expect(400);
      await http().patch(`/api/tags/${randomUUID()}`).send({}).expect(400);
      await http().patch('/api/tags/not-a-uuid').send({ name: 'x' }).expect(400);
      await http().delete('/api/tags/not-a-uuid').expect(400);
      await http().get('/api/tags').query({ nope: '1' }).expect(400);
    });
  });

  // --------------------------------------------------------------- notes
  describe('notes: create, links and the union rule', () => {
    it('creates a note with defaults and no links', async () => {
      const res = await http().post('/api/notes').send({ title: '  First note  ' }).expect(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        title: 'First note',
        content: null,
        noteType: 'GENERAL',
        contentFormat: 'MARKDOWN',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        directions: [],
        topics: [],
        tags: [],
        fileCount: 0,
      });
    });

    it('stores an empty content as null', async () => {
      const res = await http().post('/api/notes').send({ title: 'T', content: '   ' }).expect(201);
      expect(res.body.content).toBeNull();
    });

    it('links directions, topics and tags, with refs in the contract shape and order', async () => {
      const zeta = await direction('Zeta dir', { color: '#112233' });
      const alpha = await direction('Alpha dir');
      const t2 = await topic(alpha.id, 'B topic');
      const t1 = await topic(alpha.id, 'A topic');
      const tagB = await tag('beta');
      const tagA = await tag('Alpha');

      const res = await http()
        .post('/api/notes')
        .send({
          title: 'Linked',
          content: 'body',
          noteType: 'TECHNICAL',
          contentFormat: 'PLAIN_TEXT',
          directionIds: [zeta.id],
          topicIds: [t2.id, t1.id],
          tagIds: [tagB.id, tagA.id],
        })
        .expect(201);

      expect(res.body).toMatchObject({ content: 'body', noteType: 'TECHNICAL', contentFormat: 'PLAIN_TEXT' });
      expect(res.body.directions).toEqual([
        { id: alpha.id, name: 'Alpha dir', slug: null, color: null },
        { id: zeta.id, name: 'Zeta dir', slug: null, color: '#112233' },
      ]);
      expect(res.body.topics).toEqual([
        { id: t1.id, name: 'A topic', directionId: alpha.id },
        { id: t2.id, name: 'B topic', directionId: alpha.id },
      ]);
      expect(res.body.tags).toEqual([
        { id: tagA.id, name: 'Alpha', color: null },
        { id: tagB.id, name: 'beta', color: null },
      ]);

      const read = await http().get(`/api/notes/${res.body.id}`).expect(200);
      expect(read.body).toEqual(res.body);
    });

    it('union rule: choosing a topic links its direction automatically', async () => {
      const requested = await direction('Requested');
      const other = await direction('Other');
      const t = await topic(other.id, 'Topic of other');

      const res = await http()
        .post('/api/notes')
        .send({ title: 'N', directionIds: [requested.id], topicIds: [t.id] })
        .expect(201);
      expect(ids(res.body.directions)).toEqual(ids([requested, other]));

      const topicOnly = await http().post('/api/notes').send({ title: 'N2', topicIds: [t.id] }).expect(201);
      expect(ids(topicOnly.body.directions)).toEqual([other.id]);
    });

    it('ignores duplicate ids in an array', async () => {
      const d = await direction('D');
      const res = await http()
        .post('/api/notes')
        .send({ title: 'N', directionIds: [d.id, d.id] })
        .expect(201);
      expect(res.body.directions).toHaveLength(1);
    });

    it.each([
      ['direction', (id: string) => ({ directionIds: [id] })],
      ['topic', (id: string) => ({ topicIds: [id] })],
      ['tag', (id: string) => ({ tagIds: [id] })],
    ])('answers 404 for an unknown %s id and writes nothing', async (_name, body) => {
      const d = await direction('D');
      const res = await http()
        .post('/api/notes')
        .send({ title: 'N', directionIds: [d.id], ...body(randomUUID()) })
        .expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(await prisma.note.count()).toBe(0);
      expect(await prisma.noteDirection.count()).toBe(0);
      expect(await prisma.activityLog.count()).toBe(0);
    });
  });

  describe('notes: PATCH', () => {
    async function seededNote() {
      const d1 = await direction('D1');
      const d2 = await direction('D2');
      const d3 = await direction('D3');
      const t1 = await topic(d1.id, 'T1');
      const t2 = await topic(d2.id, 'T2');
      const g1 = await tag('g1');
      const g2 = await tag('g2');
      const res = await http()
        .post('/api/notes')
        .send({ title: 'Note', content: 'text', topicIds: [t1.id], tagIds: [g1.id, g2.id] })
        .expect(201);
      return { id: res.body.id as string, d1, d2, d3, t1, t2, g1, g2 };
    }

    it('changes only the fields that are sent', async () => {
      const { id, d1, t1, g1, g2 } = await seededNote();
      const res = await http().patch(`/api/notes/${id}`).send({ title: 'Renamed', noteType: 'INTERVIEW' }).expect(200);
      expect(res.body).toMatchObject({ title: 'Renamed', noteType: 'INTERVIEW', content: 'text' });
      expect(ids(res.body.directions)).toEqual([d1.id]);
      expect(ids(res.body.topics)).toEqual([t1.id]);
      expect(ids(res.body.tags)).toEqual(ids([g1, g2]));
    });

    it('clears the content with null or an empty string', async () => {
      const { id } = await seededNote();
      expect((await http().patch(`/api/notes/${id}`).send({ content: null }).expect(200)).body.content).toBeNull();
      await http().patch(`/api/notes/${id}`).send({ content: 'again' }).expect(200);
      expect((await http().patch(`/api/notes/${id}`).send({ content: '  ' }).expect(200)).body.content).toBeNull();
    });

    it('an array that is sent replaces the whole set; absent arrays stay', async () => {
      const { id, d1, t1, g1, g2 } = await seededNote();

      const onlyOneTag = await http().patch(`/api/notes/${id}`).send({ tagIds: [g2.id] }).expect(200);
      expect(ids(onlyOneTag.body.tags)).toEqual([g2.id]);
      expect(ids(onlyOneTag.body.topics)).toEqual([t1.id]);
      expect(ids(onlyOneTag.body.directions)).toEqual([d1.id]);

      const noTags = await http().patch(`/api/notes/${id}`).send({ tagIds: [] }).expect(200);
      expect(noTags.body.tags).toEqual([]);

      const back = await http().patch(`/api/notes/${id}`).send({ tagIds: [g1.id, g2.id] }).expect(200);
      expect(ids(back.body.tags)).toEqual(ids([g1, g2]));
    });

    it('topicIds without directionIds: the new topics add their directions to the CURRENT ones', async () => {
      const { id, d1, d2, t2 } = await seededNote();
      const res = await http().patch(`/api/notes/${id}`).send({ topicIds: [t2.id] }).expect(200);
      expect(ids(res.body.topics)).toEqual([t2.id]);
      // d1 stays (it was linked before), d2 is added by the topic.
      expect(ids(res.body.directions)).toEqual(ids([d1, d2]));
    });

    it('directionIds without topicIds keeps the directions of the topics that stay linked', async () => {
      const { id, d1, d3, t1 } = await seededNote();
      // The note is linked to t1 (direction d1). Asking for only d3 must not drop d1.
      const res = await http().patch(`/api/notes/${id}`).send({ directionIds: [d3.id] }).expect(200);
      expect(ids(res.body.directions)).toEqual(ids([d1, d3]));
      expect(ids(res.body.topics)).toEqual([t1.id]);

      // An empty array cannot remove it either, but unlinking the topic as well can.
      const empty = await http().patch(`/api/notes/${id}`).send({ directionIds: [] }).expect(200);
      expect(ids(empty.body.directions)).toEqual([d1.id]);
      const cleared = await http().patch(`/api/notes/${id}`).send({ directionIds: [], topicIds: [] }).expect(200);
      expect(cleared.body.directions).toEqual([]);
      expect(cleared.body.topics).toEqual([]);
    });

    it('directionIds together with topicIds: union of both', async () => {
      const { id, d3, d2, t2 } = await seededNote();
      const res = await http()
        .patch(`/api/notes/${id}`)
        .send({ directionIds: [d3.id], topicIds: [t2.id] })
        .expect(200);
      expect(ids(res.body.directions)).toEqual(ids([d3, d2]));
    });

    it('an unknown link id gives 404 and changes nothing, not even the title', async () => {
      const { id, d1, t1, g1, g2 } = await seededNote();
      await http()
        .patch(`/api/notes/${id}`)
        .send({ title: 'Should not stick', tagIds: [g1.id, randomUUID()] })
        .expect(404);

      const after = (await http().get(`/api/notes/${id}`).expect(200)).body;
      expect(after.title).toBe('Note');
      expect(ids(after.tags)).toEqual(ids([g1, g2]));
      expect(ids(after.topics)).toEqual([t1.id]);
      expect(ids(after.directions)).toEqual([d1.id]);
    });

    it('answers 404 for an unknown note', async () => {
      await http().patch(`/api/notes/${randomUUID()}`).send({ title: 'x' }).expect(404);
    });

    it('bumps updatedAt even when only links change', async () => {
      const { id, g1 } = await seededNote();
      const before = (await http().get(`/api/notes/${id}`)).body.updatedAt as string;
      await new Promise((resolve) => setTimeout(resolve, 20));
      const res = await http().patch(`/api/notes/${id}`).send({ tagIds: [g1.id] }).expect(200);
      expect(new Date(res.body.updatedAt).getTime()).toBeGreaterThan(new Date(before).getTime());
    });
  });

  describe('notes: list', () => {
    it('filters by direction, topic, tag and type', async () => {
      const d1 = await direction('D1');
      const d2 = await direction('D2');
      const t1 = await topic(d1.id, 'T1');
      const g1 = await tag('g1');
      const mk = (body: object) => http().post('/api/notes').send(body).expect(201);
      await mk({ title: 'in d1 via topic', topicIds: [t1.id], tagIds: [g1.id], noteType: 'TECHNICAL' });
      await mk({ title: 'in d1 direct', directionIds: [d1.id] });
      await mk({ title: 'in d2', directionIds: [d2.id], tagIds: [g1.id], noteType: 'TECHNICAL' });
      await mk({ title: 'nowhere' });

      const titles = async (query: object) =>
        titlesOf((await http().get('/api/notes').query(query).expect(200)).body).sort();

      expect(await titles({ directionId: d1.id })).toEqual(['in d1 direct', 'in d1 via topic']);
      expect(await titles({ topicId: t1.id })).toEqual(['in d1 via topic']);
      expect(await titles({ tagId: g1.id })).toEqual(['in d1 via topic', 'in d2']);
      expect(await titles({ noteType: 'TECHNICAL' })).toEqual(['in d1 via topic', 'in d2']);
      expect(await titles({ directionId: d2.id, tagId: g1.id, noteType: 'TECHNICAL' })).toEqual(['in d2']);
      // Unknown filter ids are not an error, just an empty page.
      const empty = await http().get('/api/notes').query({ directionId: randomUUID() }).expect(200);
      expect(empty.body).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
    });

    it('searches title and content, ignoring letter case', async () => {
      await prisma.note.createMany({
        data: [
          { title: 'Binary Trees', content: 'nodes and edges' },
          { title: 'Cooking', content: 'About the GRAPH of flavours' },
          { title: 'Unrelated', content: 'nothing here' },
        ],
      });
      const search = async (q: string) =>
        titlesOf((await http().get('/api/notes').query({ search: q }).expect(200)).body).sort();

      expect(await search('binary')).toEqual(['Binary Trees']);
      expect(await search('graph')).toEqual(['Cooking']);
      expect(await search('E')).toEqual(['Binary Trees', 'Cooking', 'Unrelated']);
      expect(await search('zzz')).toEqual([]);
    });

    it('does not treat % and _ in the search as wildcards', async () => {
      await prisma.note.createMany({
        data: [
          { title: '100% sure', content: 'x' },
          { title: 'snake_case', content: 'y' },
          { title: 'snakeXcase', content: 'z' },
          { title: 'plain', content: 'w' },
        ],
      });
      const search = async (q: string) =>
        titlesOf((await http().get('/api/notes').query({ search: q }).expect(200)).body).sort();

      expect(await search('%')).toEqual(['100% sure']);
      expect(await search('_')).toEqual(['snake_case']);
      expect(await search('snake_case')).toEqual(['snake_case']);
      expect(await search('\\')).toEqual([]);
    });

    it('sorts by title, createdAt and updatedAt with the right default direction', async () => {
      const base = new Date('2026-01-01T00:00:00Z').getTime();
      const at = (days: number) => new Date(base + days * 86_400_000);
      // Created in one order, updated in another.
      await prisma.note.create({ data: { title: 'Charlie', createdAt: at(1), updatedAt: at(30) } });
      await prisma.note.create({ data: { title: 'Alpha', createdAt: at(2), updatedAt: at(10) } });
      await prisma.note.create({ data: { title: 'Bravo', createdAt: at(3), updatedAt: at(20) } });

      const titles = async (query: object) =>
        titlesOf((await http().get('/api/notes').query(query).expect(200)).body);

      expect(await titles({})).toEqual(['Charlie', 'Bravo', 'Alpha']); // updatedAt desc
      expect(await titles({ sort: 'updatedAt', order: 'asc' })).toEqual(['Alpha', 'Bravo', 'Charlie']);
      expect(await titles({ sort: 'createdAt' })).toEqual(['Bravo', 'Alpha', 'Charlie']); // desc
      expect(await titles({ sort: 'createdAt', order: 'asc' })).toEqual(['Charlie', 'Alpha', 'Bravo']);
      expect(await titles({ sort: 'title' })).toEqual(['Alpha', 'Bravo', 'Charlie']); // asc
      expect(await titles({ sort: 'title', order: 'desc' })).toEqual(['Charlie', 'Bravo', 'Alpha']);
    });

    it('paginates with correct totals and a stable order even when sort keys are equal', async () => {
      const same = new Date('2026-02-02T00:00:00Z');
      await prisma.note.createMany({
        data: Array.from({ length: 7 }, () => ({ title: 'Same title', createdAt: same, updatedAt: same })),
      });
      const allIds = (await prisma.note.findMany({ select: { id: true } })).map((n) => n.id);

      for (const sort of ['updatedAt', 'createdAt', 'title'] as const) {
        const seen: string[] = [];
        for (const page of [1, 2, 3, 4]) {
          const res = await http().get('/api/notes').query({ sort, page, pageSize: 3 }).expect(200);
          expect(res.body).toMatchObject({ total: 7, page, pageSize: 3 });
          expect(res.body.items.length).toBe(page === 3 ? 1 : page === 4 ? 0 : 3);
          seen.push(...res.body.items.map((n: { id: string }) => n.id));
        }
        expect(seen).toHaveLength(7);
        expect([...seen].sort()).toEqual([...allIds].sort());
        // Ties are broken by id in the same direction as the sort.
        const expected = [...allIds].sort();
        if (sort !== 'title') expected.reverse();
        expect(seen).toEqual(expected);
      }
    });

    it('returns an excerpt of at most 200 characters and never the full content', async () => {
      const huge = 'word '.repeat(40_000); // exactly 200 000 characters
      expect(huge.length).toBe(200_000);

      await http().post('/api/notes').send({ title: 'Huge', content: huge }).expect(201);
      await http().post('/api/notes').send({ title: 'Spaced', content: 'a  b\n\n\tc' }).expect(201);
      await http().post('/api/notes').send({ title: 'Empty' }).expect(201);

      const res = await http().get('/api/notes').query({ sort: 'title' }).expect(200);
      const byTitle = Object.fromEntries(res.body.items.map((n: { title: string }) => [n.title, n]));

      expect(byTitle['Huge'].excerpt).toHaveLength(200);
      expect(byTitle['Huge'].excerpt.startsWith('word word word')).toBe(true);
      expect(byTitle['Spaced'].excerpt).toBe('a b c');
      expect(byTitle['Empty'].excerpt).toBeNull();
      for (const note of res.body.items) expect(note).not.toHaveProperty('content');
      // The whole page is a few kilobytes, not 200 000 characters.
      expect(JSON.stringify(res.body).length).toBeLessThan(5_000);

      // The detail route still returns everything.
      const detail = await http().get(`/api/notes/${byTitle['Huge'].id}`).expect(200);
      expect(detail.body.content).toHaveLength(huge.trim().length);
      expect(detail.body).not.toHaveProperty('excerpt');
    });

    it('includes refs and fileCount in the list items', async () => {
      const d = await direction('D');
      const t = await topic(d.id, 'T');
      const g = await tag('g');
      const created = (
        await http().post('/api/notes').send({ title: 'N', topicIds: [t.id], tagIds: [g.id] }).expect(201)
      ).body;
      await addNoteFile(created.id);

      const item = (await http().get('/api/notes').expect(200)).body.items[0];
      expect(item).toMatchObject({
        id: created.id,
        fileCount: 1,
        directions: [{ id: d.id }],
        topics: [{ id: t.id }],
        tags: [{ id: g.id }],
      });
    });
  });

  describe('notes: delete and activity', () => {
    it('deletes a note with its links and writes NOTE_CREATED / NOTE_DELETED without the content', async () => {
      const g = await tag('g');
      const created = (
        await http()
          .post('/api/notes')
          .send({ title: 'Secret plans', content: 'TOP SECRET BODY', tagIds: [g.id] })
          .expect(201)
      ).body;

      await http().delete(`/api/notes/${created.id}`).expect(204);
      await http().get(`/api/notes/${created.id}`).expect(404);
      expect(await prisma.noteTag.count()).toBe(0);
      expect(await prisma.tag.count()).toBe(1);

      const log = await prisma.activityLog.findMany({ orderBy: { createdAt: 'asc' } });
      expect(log.map((row) => [row.actionType, row.entityType, row.entityId, row.description])).toEqual([
        ['NOTE_CREATED', 'note', created.id, 'Created note "Secret plans"'],
        ['NOTE_DELETED', 'note', created.id, 'Deleted note "Secret plans"'],
      ]);
      expect(JSON.stringify(log)).not.toContain('TOP SECRET');
    });

    it('does not log ordinary edits', async () => {
      const created = (await http().post('/api/notes').send({ title: 'N' }).expect(201)).body;
      await http().patch(`/api/notes/${created.id}`).send({ title: 'N2' }).expect(200);
      expect(await prisma.activityLog.count()).toBe(1);
    });

    it('answers 404 when deleting an unknown note', async () => {
      await http().delete(`/api/notes/${randomUUID()}`).expect(404);
    });

    it('answers 409 with a clear message when the note still has files, and keeps everything', async () => {
      const created = (await http().post('/api/notes').send({ title: 'With file' }).expect(201)).body;
      await addNoteFile(created.id);

      const res = await http().delete(`/api/notes/${created.id}`).expect(409);
      expect(res.body).toMatchObject({ statusCode: 409, code: 'CONFLICT' });
      expect(res.body.message).toMatch(/Delete its files first/);
      expect((await http().get(`/api/notes/${created.id}`).expect(200)).body.fileCount).toBe(1);
      expect(await prisma.activityLog.count({ where: { actionType: 'NOTE_DELETED' } })).toBe(0);
    });
  });

  describe('notes: validation (400)', () => {
    it('rejects bad input', async () => {
      await http().post('/api/notes').send({ title: '   ' }).expect(400);
      await http().post('/api/notes').send({}).expect(400);
      await http().post('/api/notes').send({ title: 'x'.repeat(251) }).expect(400);
      await http().post('/api/notes').send({ title: 'ok', surprise: true }).expect(400);
      await http().post('/api/notes').send({ title: 'ok', noteType: 'NOPE' }).expect(400);
      await http().post('/api/notes').send({ title: 'ok', directionIds: ['not-a-uuid'] }).expect(400);
      await http()
        .post('/api/notes')
        .send({ title: 'ok', tagIds: Array.from({ length: 51 }, () => randomUUID()) })
        .expect(400);
      await http().post('/api/notes').send({ title: 'ok', content: 'x'.repeat(200_001) }).expect(400);
      await http().patch(`/api/notes/${randomUUID()}`).send({}).expect(400);
      await http().patch(`/api/notes/${randomUUID()}`).send({ title: '' }).expect(400);
      await http().get('/api/notes/not-a-uuid').expect(400);
      await http().delete('/api/notes/not-a-uuid').expect(400);
      expect(await prisma.note.count()).toBe(0);
    });

    it('rejects bad list queries', async () => {
      await http().get('/api/notes').query({ pageSize: 101 }).expect(400);
      await http().get('/api/notes').query({ pageSize: 0 }).expect(400);
      await http().get('/api/notes').query({ page: 0 }).expect(400);
      await http().get('/api/notes').query({ sort: 'content' }).expect(400);
      await http().get('/api/notes').query({ order: 'sideways' }).expect(400);
      await http().get('/api/notes').query({ directionId: 'nope' }).expect(400);
      await http().get('/api/notes').query({ noteType: 'NOPE' }).expect(400);
      await http().get('/api/notes').query({ unknown: 'x' }).expect(400);
      await http().get('/api/notes').query({ search: 'x'.repeat(201) }).expect(400);
      await http().get('/api/notes').query({ pageSize: 100 }).expect(200);
    });
  });

  describe('NUL characters (400)', () => {
    it('are refused everywhere text reaches the database', async () => {
      await http().post('/api/notes').send({ title: 'a\u0000b' }).expect(400);
      await http().post('/api/notes').send({ title: 'ok', content: 'a\u0000b' }).expect(400);
      await http().get('/api/notes?search=%00').expect(400);
      await http().post('/api/tags').send({ name: 'a\u0000b' }).expect(400);
      await http().get('/api/tags?search=%00').expect(400);
      await http().post('/api/resources').send({ title: 'a\u0000b' }).expect(400);
      await http().post('/api/resources').send({ title: 'ok', description: 'a\u0000b' }).expect(400);
      await http().post('/api/resources').send({ title: 'ok', url: 'https://example.com/a\u0000b' }).expect(400);
      await http().get('/api/resources?search=%00').expect(400);
      expect(await prisma.note.count()).toBe(0);
      expect(await prisma.tag.count()).toBe(0);
      expect(await prisma.resource.count()).toBe(0);
    });
  });

  // ----------------------------------------------------------- resources
  describe('resources', () => {
    it('creates a resource with defaults, links and the union rule', async () => {
      const d = await direction('D');
      const other = await direction('Other');
      const t = await topic(other.id, 'T');
      const g = await tag('g');

      const bare = await http().post('/api/resources').send({ title: 'Bare' }).expect(201);
      expect(bare.body).toEqual({
        id: expect.any(String),
        title: 'Bare',
        url: null,
        resourceType: 'OTHER',
        description: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        directions: [],
        topics: [],
        tags: [],
        fileCount: 0,
      });

      const res = await http()
        .post('/api/resources')
        .send({
          title: 'Docs',
          url: ' https://example.com/docs ',
          resourceType: 'DOCUMENT',
          description: 'Official docs',
          directionIds: [d.id],
          topicIds: [t.id],
          tagIds: [g.id],
        })
        .expect(201);
      expect(res.body).toMatchObject({
        url: 'https://example.com/docs',
        resourceType: 'DOCUMENT',
        description: 'Official docs',
        tags: [{ id: g.id, name: 'g', color: null }],
        topics: [{ id: t.id, name: 'T', directionId: other.id }],
      });
      expect(ids(res.body.directions)).toEqual(ids([d, other]));
      expect((await http().get(`/api/resources/${res.body.id}`).expect(200)).body).toEqual(res.body);
    });

    it('stores an empty url and description as null', async () => {
      const res = await http().post('/api/resources').send({ title: 'T', url: '  ', description: '' }).expect(201);
      expect(res.body).toMatchObject({ url: null, description: null });
    });

    it.each([
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      'ftp://example.com',
      '/relative',
      'example.com',
      'https://',
      'https:///example.com',
      'http://exa\nmple.com',
      'http://exa\tmple.com/x',
    ])('rejects the url %s (400)', async (url) => {
      await http().post('/api/resources').send({ title: 'T', url }).expect(400);
      expect(await prisma.resource.count()).toBe(0);
    });

    it('rejects a url longer than 2048 characters (400) on create and patch', async () => {
      const url = `https://example.com/${'a'.repeat(2048)}`;
      await http().post('/api/resources').send({ title: 'T', url }).expect(400);
      const created = (await http().post('/api/resources').send({ title: 'T' }).expect(201)).body;
      await http().patch(`/api/resources/${created.id}`).send({ url }).expect(400);
      await http().patch(`/api/resources/${created.id}`).send({ url: 'javascript:alert(1)' }).expect(400);
    });

    it('answers 404 for an unknown link id and writes nothing', async () => {
      await http().post('/api/resources').send({ title: 'T', topicIds: [randomUUID()] }).expect(404);
      expect(await prisma.resource.count()).toBe(0);
      expect(await prisma.activityLog.count()).toBe(0);
    });

    it('PATCH: replace semantics, url cleared with null, topicIds without directionIds', async () => {
      const d1 = await direction('D1');
      const d2 = await direction('D2');
      const t2 = await topic(d2.id, 'T2');
      const g = await tag('g');
      const created = (
        await http()
          .post('/api/resources')
          .send({ title: 'R', url: 'https://example.com', directionIds: [d1.id], tagIds: [g.id] })
          .expect(201)
      ).body;

      const res = await http()
        .patch(`/api/resources/${created.id}`)
        .send({ url: null, topicIds: [t2.id], tagIds: [] })
        .expect(200);
      expect(res.body.url).toBeNull();
      expect(res.body.tags).toEqual([]);
      expect(ids(res.body.directions)).toEqual(ids([d1, d2]));

      // Only directionIds: the direction of the linked topic (d2) stays.
      const onlyDirections = await http()
        .patch(`/api/resources/${created.id}`)
        .send({ directionIds: [d1.id] })
        .expect(200);
      expect(ids(onlyDirections.body.directions)).toEqual(ids([d1, d2]));

      await http().patch(`/api/resources/${created.id}`).send({ tagIds: [randomUUID()], title: 'nope' }).expect(404);
      expect((await http().get(`/api/resources/${created.id}`)).body.title).toBe('R');
      await http().patch(`/api/resources/${randomUUID()}`).send({ title: 'x' }).expect(404);
    });

    it('answers 404 for a mix of valid and unknown link ids and writes nothing', async () => {
      const d1 = await direction('D1');
      const d2 = await direction('D2');
      const t = await topic(d1.id, 'T');
      const g1 = await tag('g1');
      const g2 = await tag('g2');
      const created = (
        await http()
          .post('/api/resources')
          .send({ title: 'R', topicIds: [t.id], tagIds: [g1.id] })
          .expect(201)
      ).body;

      for (const body of [
        { tagIds: [g2.id, randomUUID()] },
        { directionIds: [d2.id, randomUUID()] },
        { topicIds: [t.id, randomUUID()] },
      ]) {
        await http().patch(`/api/resources/${created.id}`).send({ title: 'Changed', ...body }).expect(404);
      }
      const after = (await http().get(`/api/resources/${created.id}`).expect(200)).body;
      expect(after.title).toBe('R');
      expect(ids(after.tags)).toEqual([g1.id]);
      expect(ids(after.topics)).toEqual([t.id]);
      expect(ids(after.directions)).toEqual([d1.id]);
    });

    it('lists with filters, search in title, description and url, sorting and pagination', async () => {
      const d = await direction('D');
      const g = await tag('g');
      const mk = (body: object) => http().post('/api/resources').send(body).expect(201);
      await mk({ title: 'Alpha video', resourceType: 'VIDEO', directionIds: [d.id] });
      await mk({ title: 'Bravo', description: 'Learn about GRAPHS', tagIds: [g.id] });
      await mk({ title: 'Charlie', url: 'https://algorithms.example.org/trees' });

      const titles = async (query: object) =>
        titlesOf((await http().get('/api/resources').query(query).expect(200)).body);

      expect(await titles({ resourceType: 'VIDEO' })).toEqual(['Alpha video']);
      expect(await titles({ directionId: d.id })).toEqual(['Alpha video']);
      expect(await titles({ tagId: g.id })).toEqual(['Bravo']);
      expect(await titles({ search: 'graphs' })).toEqual(['Bravo']);
      expect(await titles({ search: 'ALGORITHMS' })).toEqual(['Charlie']);
      expect(await titles({ search: 'alpha' })).toEqual(['Alpha video']);
      expect(await titles({ sort: 'title' })).toEqual(['Alpha video', 'Bravo', 'Charlie']);
      expect(await titles({ sort: 'title', order: 'desc' })).toEqual(['Charlie', 'Bravo', 'Alpha video']);

      const page2 = await http().get('/api/resources').query({ sort: 'title', pageSize: 2, page: 2 }).expect(200);
      expect(page2.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(titlesOf(page2.body)).toEqual(['Charlie']);
    });

    it('does not treat % and _ in the search as wildcards', async () => {
      await prisma.resource.createMany({
        data: [
          { title: '50% off', url: 'https://a.example.com' },
          { title: 'a_b', description: 'x' },
          { title: 'axb' },
        ],
      });
      const search = async (q: string) =>
        titlesOf((await http().get('/api/resources').query({ search: q }).expect(200)).body).sort();
      expect(await search('%')).toEqual(['50% off']);
      expect(await search('_')).toEqual(['a_b']);
    });

    it('paginates stably when sort keys are equal', async () => {
      const same = new Date('2026-02-02T00:00:00Z');
      await prisma.resource.createMany({
        data: Array.from({ length: 5 }, () => ({ title: 'Same', createdAt: same, updatedAt: same })),
      });
      const seen: string[] = [];
      for (const page of [1, 2, 3]) {
        const res = await http().get('/api/resources').query({ page, pageSize: 2 }).expect(200);
        expect(res.body.total).toBe(5);
        seen.push(...res.body.items.map((r: { id: string }) => r.id));
      }
      expect(new Set(seen).size).toBe(5);
    });

    it('deletes a resource and logs it without the url or description', async () => {
      const created = (
        await http()
          .post('/api/resources')
          .send({ title: 'Docs', url: 'https://private.example.com/x', description: 'PRIVATE DESCRIPTION' })
          .expect(201)
      ).body;
      await http().delete(`/api/resources/${created.id}`).expect(204);
      await http().get(`/api/resources/${created.id}`).expect(404);

      const log = await prisma.activityLog.findMany({ orderBy: { createdAt: 'asc' } });
      expect(log.map((row) => [row.actionType, row.entityType, row.description])).toEqual([
        ['RESOURCE_CREATED', 'resource', 'Created resource "Docs"'],
        ['RESOURCE_DELETED', 'resource', 'Deleted resource "Docs"'],
      ]);
      const text = JSON.stringify(log);
      expect(text).not.toContain('private.example.com');
      expect(text).not.toContain('PRIVATE DESCRIPTION');
      await http().delete(`/api/resources/${randomUUID()}`).expect(404);
    });

    it('answers 409 when deleting a resource that still has files', async () => {
      const created = (await http().post('/api/resources').send({ title: 'With file' }).expect(201)).body;
      await addResourceFile(created.id);
      const res = await http().delete(`/api/resources/${created.id}`).expect(409);
      expect(res.body.message).toMatch(/Delete its files first/);
      expect((await http().get(`/api/resources/${created.id}`).expect(200)).body.fileCount).toBe(1);
    });

    it('validates input (400)', async () => {
      await http().post('/api/resources').send({ title: '' }).expect(400);
      await http().post('/api/resources').send({ title: 'ok', nope: 1 }).expect(400);
      await http().post('/api/resources').send({ title: 'ok', resourceType: 'NOPE' }).expect(400);
      await http().post('/api/resources').send({ title: 'ok', description: 'x'.repeat(5001) }).expect(400);
      await http().patch(`/api/resources/${randomUUID()}`).send({}).expect(400);
      await http().get('/api/resources/not-a-uuid').expect(400);
      await http().get('/api/resources').query({ pageSize: 101 }).expect(400);
      await http().get('/api/resources').query({ noteType: 'GENERAL' }).expect(400);
    });
  });

  describe('uppercase ids', () => {
    it('de-duplicates ids that differ only by letter case', async () => {
      const d = await direction('D');
      const t = await topic(d.id, 'T');

      const dup = await http()
        .post('/api/notes')
        .send({ title: 'N', directionIds: [d.id, d.id.toUpperCase()] })
        .expect(201);
      expect(dup.body.directions).toHaveLength(1);

      const mixed = await http()
        .post('/api/notes')
        .send({ title: 'N2', topicIds: [t.id], directionIds: [d.id.toUpperCase()] })
        .expect(201);
      expect(ids(mixed.body.directions)).toEqual([d.id]);
      expect(ids(mixed.body.topics)).toEqual([t.id]);
    });
  });

  describe('row lock (union rule under concurrency)', () => {
    const WAIT_MS = 300;
    const pending = Symbol('pending');

    /**
     * Holds FOR UPDATE on a row from a second connection pool, runs `send` meanwhile and
     * proves the request does not finish until the lock is released. A service that
     * forgot the lock would answer within milliseconds.
     */
    async function expectWaitsForLock(
      table: 'notes' | 'resources',
      id: string,
      send: () => PromiseLike<{ status: number }>,
    ) {
      const other = createPrismaService();
      let release: () => void = () => undefined;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      let locked: () => void = () => undefined;
      const lockTaken = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const outer = other.$transaction(
        async (tx) => {
          await tx.$queryRawUnsafe(`SELECT id FROM ${table} WHERE id = $1::uuid FOR UPDATE`, id);
          locked();
          await hold;
        },
        { timeout: 20_000 },
      );
      let response: Promise<{ status: number }> | undefined;
      try {
        await lockTaken;
        response = Promise.resolve(send());
        const early = await Promise.race([
          response,
          new Promise<typeof pending>((resolve) => setTimeout(() => resolve(pending), WAIT_MS)),
        ]);
        expect(early).toBe(pending);
        release();
        await outer;
        return await response;
      } finally {
        release();
        await outer.catch(() => undefined);
        await response?.catch(() => undefined);
        await other.onModuleDestroy();
      }
    }

    it('makes a note PATCH wait for the row lock and keep the union rule', async () => {
      const d1 = await direction('D1');
      const d2 = await direction('D2');
      const t = await topic(d2.id, 'T');
      const note = (await http().post('/api/notes').send({ title: 'N' }).expect(201)).body;

      const res = await expectWaitsForLock('notes', note.id, () =>
        http().patch(`/api/notes/${note.id}`).send({ topicIds: [t.id], directionIds: [d1.id] }),
      );
      expect(res.status).toBe(200);
      const after = (await http().get(`/api/notes/${note.id}`).expect(200)).body;
      expect(ids(after.directions)).toEqual(ids([d1, d2]));
    });

    it('makes a resource PATCH wait for the row lock', async () => {
      const d2 = await direction('D2');
      const t = await topic(d2.id, 'T');
      const resource = (await http().post('/api/resources').send({ title: 'R' }).expect(201)).body;

      const res = await expectWaitsForLock('resources', resource.id, () =>
        http().patch(`/api/resources/${resource.id}`).send({ topicIds: [t.id] }),
      );
      expect(res.status).toBe(200);
      expect(ids((await http().get(`/api/resources/${resource.id}`)).body.directions)).toEqual([d2.id]);
    });

    it('makes note and resource DELETE wait for the row lock', async () => {
      const note = (await http().post('/api/notes').send({ title: 'N' }).expect(201)).body;
      const resource = (await http().post('/api/resources').send({ title: 'R' }).expect(201)).body;

      const n = await expectWaitsForLock('notes', note.id, () => http().delete(`/api/notes/${note.id}`));
      const r = await expectWaitsForLock('resources', resource.id, () =>
        http().delete(`/api/resources/${resource.id}`),
      );
      expect([n.status, r.status]).toEqual([204, 204]);
      expect(await prisma.note.count()).toBe(0);
      expect(await prisma.resource.count()).toBe(0);
    });

    it('keeps the direction of a topic when two PATCHes of one note run at the same time', async () => {
      const d1 = await direction('D1');
      const d2 = await direction('D2');
      const t = await topic(d2.id, 'T');

      for (let round = 0; round < 10; round++) {
        const note = (await http().post('/api/notes').send({ title: `N${round}` }).expect(201)).body;
        const [a, b] = await Promise.all([
          http().patch(`/api/notes/${note.id}`).send({ topicIds: [t.id] }),
          http().patch(`/api/notes/${note.id}`).send({ directionIds: [d1.id] }),
        ]);
        expect([a.status, b.status]).toEqual([200, 200]);

        const after = (await http().get(`/api/notes/${note.id}`).expect(200)).body;
        expect(ids(after.topics)).toEqual([t.id]);
        // Whatever the order, the topic's direction D2 must be there; D1 too, because
        // the directionIds request was applied (before or after the topic one).
        expect(ids(after.directions)).toContain(d2.id);
      }
    });
  });

  describe('deleting a direction or topic', () => {
    it('removes the links but never the notes and resources', async () => {
      const d = await direction('D');
      const t = await topic(d.id, 'T');
      const note = (await http().post('/api/notes').send({ title: 'N', topicIds: [t.id] }).expect(201)).body;
      const resource = (await http().post('/api/resources').send({ title: 'R', topicIds: [t.id] }).expect(201)).body;

      await prisma.topic.delete({ where: { id: t.id } });
      await prisma.learningDirection.delete({ where: { id: d.id } });

      for (const url of [`/api/notes/${note.id}`, `/api/resources/${resource.id}`]) {
        const res = await http().get(url).expect(200);
        expect(res.body.directions).toEqual([]);
        expect(res.body.topics).toEqual([]);
      }
    });
  });
});
