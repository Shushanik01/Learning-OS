import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import { StorageDeletionService } from '../files/storage-deletion.service.js';
import { Prisma, type ContentFormat, type NoteType } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EXCERPT_SOURCE_LENGTH, makeExcerpt } from './excerpt.js';
import { LINK_REFS_SELECT, toLinkRefs, type DirectionRef, type TagRef, type TopicRef } from './link-refs.js';
import { linkCreates, linkReplaces } from './link-writes.js';
import { buildOrderBy, pageWindow } from './list-query.js';
import type { Page } from './library.schemas.js';
import { LinksService } from './links.service.js';
import { buildNoteWhere } from './notes.query.js';
import type { CreateNoteDto, NoteListQuery, UpdateNoteDto } from './notes.schemas.js';

export interface NoteSummary {
  id: string;
  title: string;
  noteType: NoteType;
  contentFormat: ContentFormat;
  excerpt: string | null;
  createdAt: string;
  updatedAt: string;
  directions: DirectionRef[];
  topics: TopicRef[];
  tags: TagRef[];
  fileCount: number;
}

export interface Note extends Omit<NoteSummary, 'excerpt'> {
  content: string | null;
}

// Everything except `content`: the list must never load the text of the notes.
const SUMMARY_SELECT = {
  id: true,
  title: true,
  noteType: true,
  contentFormat: true,
  createdAt: true,
  updatedAt: true,
  ...LINK_REFS_SELECT,
  _count: { select: { files: true } },
} satisfies Prisma.NoteSelect;

const DETAIL_SELECT = { ...SUMMARY_SELECT, content: true } satisfies Prisma.NoteSelect;

type SummaryRow = Prisma.NoteGetPayload<{ select: typeof SUMMARY_SELECT }>;
type DetailRow = Prisma.NoteGetPayload<{ select: typeof DETAIL_SELECT }>;

function toSummary(row: SummaryRow, excerpt: string | null): NoteSummary {
  return {
    id: row.id,
    title: row.title,
    noteType: row.noteType,
    contentFormat: row.contentFormat,
    excerpt,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...toLinkRefs(row),
    fileCount: row._count.files,
  };
}

function toNote(row: DetailRow): Note {
  return {
    id: row.id,
    title: row.title,
    noteType: row.noteType,
    contentFormat: row.contentFormat,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...toLinkRefs(row),
    fileCount: row._count.files,
  };
}

@Injectable()
export class NotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly links: LinksService,
    private readonly activity: ActivityService,
    private readonly storageDeletions: StorageDeletionService,
  ) {}

  async list(query: NoteListQuery): Promise<Page<NoteSummary>> {
    const where = buildNoteWhere(query);
    const [total, rows] = await Promise.all([
      this.prisma.note.count({ where }),
      this.prisma.note.findMany({
        where,
        orderBy: buildOrderBy(query.sort, query.order),
        ...pageWindow(query.page, query.pageSize),
        select: SUMMARY_SELECT,
      }),
    ]);

    const excerpts = await this.loadExcerpts(rows.map((row) => row.id));
    return {
      items: rows.map((row) => toSummary(row, excerpts.get(row.id) ?? null)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(id: string): Promise<Note> {
    const row = await this.prisma.note.findUnique({ where: { id }, select: DETAIL_SELECT });
    if (!row) throw new NotFoundException('Note not found');
    return toNote(row);
  }

  async create(dto: CreateNoteDto): Promise<Note> {
    // One transaction: the note, its links and the activity row appear together or not at all.
    return this.prisma.$transaction(async (tx) => {
      const links = await this.links.resolve(tx, dto);
      const row = await tx.note.create({
        data: {
          title: dto.title,
          content: dto.content,
          noteType: dto.noteType,
          contentFormat: dto.contentFormat,
          ...linkCreates(links),
        },
        select: DETAIL_SELECT,
      });
      await this.activity.record(
        {
          actionType: 'NOTE_CREATED',
          entityType: 'note',
          entityId: row.id,
          description: `Created note "${row.title}"`,
        },
        tx,
      );
      return toNote(row);
    });
  }

  async update(id: string, dto: UpdateNoteDto): Promise<Note> {
    return this.prisma.$transaction(async (tx) => {
      // Lock the row first. Two PATCHes of the same note would otherwise both read the
      // same "current" links and the second write could remove what the first one
      // added (e.g. the direction of a new topic). The lock makes them run one after
      // the other, and delete takes it too so a delete cannot interleave with a PATCH.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM notes WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException('Note not found');

      // The current directions and topics are needed for the union rule: a request that
      // changes only one of the two sets must still keep the other one consistent.
      const current = await tx.note.findUnique({
        where: { id },
        select: {
          directions: { select: { directionId: true } },
          topics: { select: { topicId: true } },
        },
      });
      if (!current) throw new NotFoundException('Note not found');

      const links = await this.links.resolve(tx, dto, {
        directionIds: current.directions.map((link) => link.directionId),
        topicIds: current.topics.map((link) => link.topicId),
      });
      const row = await tx.note.update({
        where: { id },
        data: {
          title: dto.title,
          content: dto.content,
          noteType: dto.noteType,
          contentFormat: dto.contentFormat,
          // A links-only change would not touch any column, so Prisma would not bump updatedAt itself.
          updatedAt: new Date(),
          ...linkReplaces(links),
        },
        select: DETAIL_SELECT,
      });
      return toNote(row);
    });
  }

  async remove(id: string): Promise<void> {
    const pendingKeys = await this.prisma.$transaction(async (tx) => {
      // Lock the row first. Two PATCHes of the same note would otherwise both read the
      // same "current" links and the second write could remove what the first one
      // added (e.g. the direction of a new topic). The lock makes them run one after
      // the other, and delete takes it too so a delete cannot interleave with a PATCH.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM notes WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException('Note not found');

      const note = await tx.note.findUnique({
        where: { id },
        select: { title: true, _count: { select: { files: true } } },
      });
      if (!note) throw new NotFoundException('Note not found');

      // The database would refuse too (RESTRICT), but its error is generic. Checking first gives
      // the user a message that says what to do. Files must go through the file
      // workflow because their objects live in storage and would be orphaned.
      if (note._count.files > 0) {
        throw new ConflictException('This note still has files. Delete its files first');
      }

      // Unfinished uploads go away with the note (CASCADE), so their pending objects are queued for
      // deletion first, in this transaction. They are deleted after the commit.
      const keys = await this.storageDeletions.queueUnfinishedUploads(tx, 'note_id', id);

      await tx.note.delete({ where: { id } });
      await this.activity.record(
        {
          actionType: 'NOTE_DELETED',
          entityType: 'note',
          entityId: id,
          description: `Deleted note "${note.title}"`,
        },
        tx,
      );
      return keys;
    });
    await this.storageDeletions.processKeys(pendingKeys);
  }

  /**
   * A note can hold 200 000 characters and a page has up to 100 notes, so the list query
   * does not select `content` at all. The excerpt is cut in the database
   * (`left`) and only that start of the text is sent over the wire.
   */
  private async loadExcerpts(ids: string[]): Promise<Map<string, string | null>> {
    if (ids.length === 0) return new Map();
    const heads = await this.prisma.$queryRaw<{ id: string; head: string | null }[]>(
      Prisma.sql`
        SELECT id::text AS id, left(content, ${EXCERPT_SOURCE_LENGTH}::int) AS head
        FROM notes
        WHERE id = ANY(${ids}::uuid[])`,
    );
    return new Map(heads.map(({ id, head }) => [id, makeExcerpt(head)]));
  }
}
