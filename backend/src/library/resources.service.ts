import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import { StorageDeletionService } from '../files/storage-deletion.service.js';
import type { Prisma, ResourceType } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LINK_REFS_SELECT, toLinkRefs, type DirectionRef, type TagRef, type TopicRef } from './link-refs.js';
import { linkCreates, linkReplaces } from './link-writes.js';
import { buildOrderBy, pageWindow } from './list-query.js';
import type { Page } from './library.schemas.js';
import { LinksService } from './links.service.js';
import { buildResourceWhere } from './resources.query.js';
import type { CreateResourceDto, ResourceListQuery, UpdateResourceDto } from './resources.schemas.js';

export interface Resource {
  id: string;
  title: string;
  url: string | null;
  resourceType: ResourceType;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  directions: DirectionRef[];
  topics: TopicRef[];
  tags: TagRef[];
  fileCount: number;
}
export type ResourceSummary = Resource;

// A resource's description is short (max 5 000), so list and detail return the same shape.
const RESOURCE_SELECT = {
  id: true,
  title: true,
  url: true,
  resourceType: true,
  description: true,
  createdAt: true,
  updatedAt: true,
  ...LINK_REFS_SELECT,
  _count: { select: { files: true } },
} satisfies Prisma.ResourceSelect;

type ResourceRow = Prisma.ResourceGetPayload<{ select: typeof RESOURCE_SELECT }>;

function toResource(row: ResourceRow): Resource {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    resourceType: row.resourceType,
    description: row.description,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...toLinkRefs(row),
    fileCount: row._count.files,
  };
}

@Injectable()
export class ResourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly links: LinksService,
    private readonly activity: ActivityService,
    private readonly storageDeletions: StorageDeletionService,
  ) {}

  async list(query: ResourceListQuery): Promise<Page<ResourceSummary>> {
    const where = buildResourceWhere(query);
    const [total, rows] = await Promise.all([
      this.prisma.resource.count({ where }),
      this.prisma.resource.findMany({
        where,
        orderBy: buildOrderBy(query.sort, query.order),
        ...pageWindow(query.page, query.pageSize),
        select: RESOURCE_SELECT,
      }),
    ]);
    return { items: rows.map(toResource), total, page: query.page, pageSize: query.pageSize };
  }

  async get(id: string): Promise<Resource> {
    const row = await this.prisma.resource.findUnique({ where: { id }, select: RESOURCE_SELECT });
    if (!row) throw new NotFoundException('Resource not found');
    return toResource(row);
  }

  async create(dto: CreateResourceDto): Promise<Resource> {
    // One transaction: the resource, its links and the activity row appear together or not at all.
    return this.prisma.$transaction(async (tx) => {
      const links = await this.links.resolve(tx, dto);
      const row = await tx.resource.create({
        data: {
          title: dto.title,
          url: dto.url,
          resourceType: dto.resourceType,
          description: dto.description,
          ...linkCreates(links),
        },
        select: RESOURCE_SELECT,
      });
      // Only the title goes to the log: never the url or the description.
      await this.activity.record(
        {
          actionType: 'RESOURCE_CREATED',
          entityType: 'resource',
          entityId: row.id,
          description: `Created resource "${row.title}"`,
        },
        tx,
      );
      return toResource(row);
    });
  }

  async update(id: string, dto: UpdateResourceDto): Promise<Resource> {
    return this.prisma.$transaction(async (tx) => {
      // Lock the row first. Two PATCHes of the same resource would otherwise both read the
      // same "current" links and the second write could remove what the first one
      // added (e.g. the direction of a new topic). The lock makes them run one after
      // the other, and delete takes it too so a delete cannot interleave with a PATCH.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM resources WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException('Resource not found');

      // The current directions and topics are needed for the union rule: a request that
      // changes only one of the two sets must still keep the other one consistent.
      const current = await tx.resource.findUnique({
        where: { id },
        select: {
          directions: { select: { directionId: true } },
          topics: { select: { topicId: true } },
        },
      });
      if (!current) throw new NotFoundException('Resource not found');

      const links = await this.links.resolve(tx, dto, {
        directionIds: current.directions.map((link) => link.directionId),
        topicIds: current.topics.map((link) => link.topicId),
      });
      const row = await tx.resource.update({
        where: { id },
        data: {
          title: dto.title,
          url: dto.url,
          resourceType: dto.resourceType,
          description: dto.description,
          // A links-only change would not touch any column, so Prisma would not bump updatedAt itself.
          updatedAt: new Date(),
          ...linkReplaces(links),
        },
        select: RESOURCE_SELECT,
      });
      return toResource(row);
    });
  }

  async remove(id: string): Promise<void> {
    const pendingKeys = await this.prisma.$transaction(async (tx) => {
      // Lock the row first. Two PATCHes of the same resource would otherwise both read the
      // same "current" links and the second write could remove what the first one
      // added (e.g. the direction of a new topic). The lock makes them run one after
      // the other, and delete takes it too so a delete cannot interleave with a PATCH.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM resources WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException('Resource not found');

      const resource = await tx.resource.findUnique({
        where: { id },
        select: { title: true, _count: { select: { files: true } } },
      });
      if (!resource) throw new NotFoundException('Resource not found');

      // Same reasoning as for notes: a clear message instead of the generic RESTRICT error.
      if (resource._count.files > 0) {
        throw new ConflictException('This resource still has files. Delete its files first');
      }

      // Unfinished uploads go away with the resource (CASCADE), so their pending objects are queued for
      // deletion first, in this transaction. They are deleted after the commit.
      const keys = await this.storageDeletions.queueUnfinishedUploads(tx, 'resource_id', id);

      await tx.resource.delete({ where: { id } });
      await this.activity.record(
        {
          actionType: 'RESOURCE_DELETED',
          entityType: 'resource',
          entityId: id,
          description: `Deleted resource "${resource.title}"`,
        },
        tx,
      );
      return keys;
    });
    await this.storageDeletions.processKeys(pendingKeys);
  }
}
