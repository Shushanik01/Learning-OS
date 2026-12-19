import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { compareLowerName } from './link-refs.js';
import { isPrismaError } from './prisma-errors.js';
import { containsText } from './search.js';
import type { CreateTagDto, TagListQuery, UpdateTagDto } from './tags.schemas.js';

export interface Tag {
  id: string;
  name: string;
  color: string | null;
  createdAt: string;
  noteCount: number;
  resourceCount: number;
}

// _count gives the numbers in the same query, no row of a note is read.
const TAG_SELECT = {
  id: true,
  name: true,
  color: true,
  createdAt: true,
  _count: { select: { noteTags: true, resourceTags: true } },
} satisfies Prisma.TagSelect;

type TagRow = Prisma.TagGetPayload<{ select: typeof TAG_SELECT }>;

function toTag(row: TagRow): Tag {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    createdAt: row.createdAt.toISOString(),
    noteCount: row._count.noteTags,
    resourceCount: row._count.resourceTags,
  };
}

@Injectable()
export class TagsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: TagListQuery): Promise<Tag[]> {
    const rows = await this.prisma.tag.findMany({
      where: query.search ? { name: containsText(query.search) } : undefined,
      select: TAG_SELECT,
    });
    // Prisma cannot order by lower(name); a personal app has few tags, so sort here.
    return rows.sort(compareLowerName).map(toTag);
  }

  async create(dto: CreateTagDto): Promise<Tag> {
    try {
      const row = await this.prisma.tag.create({
        data: { name: dto.name, color: dto.color },
        select: TAG_SELECT,
      });
      return toTag(row);
    } catch (error) {
      throw this.translate(error, dto.name);
    }
  }

  async update(id: string, dto: UpdateTagDto): Promise<Tag> {
    try {
      const row = await this.prisma.tag.update({
        where: { id },
        data: { name: dto.name, color: dto.color },
        select: TAG_SELECT,
      });
      return toTag(row);
    } catch (error) {
      throw this.translate(error, dto.name);
    }
  }

  /** The link rows of notes and resources go away by DB cascade; the notes and resources stay. */
  async remove(id: string): Promise<void> {
    try {
      await this.prisma.tag.delete({ where: { id } });
    } catch (error) {
      throw this.translate(error);
    }
  }

  /**
   * The database has a UNIQUE INDEX on lower(name): "Python" and "python" are the
   * same tag. Reading the error (instead of checking first) is also correct when
   * two requests arrive at the same time.
   */
  private translate(error: unknown, name?: string): unknown {
    if (isPrismaError(error, 'P2002')) {
      return new ConflictException(`A tag named "${name ?? ''}" already exists (tag names ignore letter case)`);
    }
    if (isPrismaError(error, 'P2025')) return new NotFoundException('Tag not found');
    return error;
  }
}
