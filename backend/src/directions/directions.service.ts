import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import { dbViolationOf, isTransactionConflict } from '../common/db-errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { compareDirections } from './direction-order.js';
import { loadProgress, toProgress } from './direction-progress.js';
import { toDirectionResponse, type DirectionResponse } from './directions.mapper.js';
import type { CreateDirectionDto, UpdateDirectionDto } from './directions.schemas.js';
import { isPrismaError } from './prisma-errors.js';

const DUPLICATE_NAME = 'A learning direction with this name already exists';
const HAS_TOPICS = 'Delete the topics of this direction first';
const HAS_SESSIONS = 'This direction has learning sessions.';

@Injectable()
export class DirectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(): Promise<DirectionResponse[]> {
    const rows = (await this.prisma.learningDirection.findMany()).sort(compareDirections);
    // One aggregation query for every direction, not one per direction.
    const progress = await loadProgress(
      this.prisma,
      rows.map((row) => row.id),
    );
    return rows.map((row) => toDirectionResponse(row, progress.get(row.id) ?? toProgress(undefined)));
  }

  async get(id: string): Promise<DirectionResponse> {
    const row = await this.prisma.learningDirection.findUnique({ where: { id } });
    if (row === null) throw notFound();
    return this.withProgress(row);
  }

  async getBySlug(slug: string): Promise<DirectionResponse> {
    const row = await this.prisma.learningDirection.findUnique({ where: { slug } });
    if (row === null) throw notFound();
    return this.withProgress(row);
  }

  async create(dto: CreateDirectionDto): Promise<DirectionResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.learningDirection.create({ data: dto });
        await this.activity.record(
          {
            actionType: 'DIRECTION_CREATED',
            entityType: 'learning_direction',
            entityId: created.id,
            description: `Created learning direction "${created.name}"`,
          },
          tx,
        );
        return created;
      });
      // A new direction has no topics yet.
      return toDirectionResponse(row, toProgress(undefined));
    } catch (error) {
      // The unique index is the real check: two parallel requests with the same
      // name cannot both pass a "does it exist?" query, but only one can insert.
      if (isPrismaError(error, 'P2002')) throw new ConflictException(DUPLICATE_NAME);
      throw error;
    }
  }

  async update(id: string, dto: UpdateDirectionDto): Promise<DirectionResponse> {
    const current = await this.prisma.learningDirection.findUnique({ where: { id } });
    if (current === null) throw notFound();

    // Sending the same name back is allowed: a form that always submits every
    // field must still be able to edit the colour of a fixed direction.
    if (current.slug !== null && dto.name !== undefined && dto.name !== current.name) {
      throw new ConflictException('A fixed learning direction cannot be renamed');
    }

    try {
      const row = await this.prisma.learningDirection.update({ where: { id }, data: dto });
      return await this.withProgress(row);
    } catch (error) {
      if (isPrismaError(error, 'P2002')) throw new ConflictException(DUPLICATE_NAME);
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        // The same lock that topic creation takes: a topic cannot be added
        // between our "has topics?" check and the delete.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM learning_directions WHERE id = ${id}::uuid FOR UPDATE`;
        if (locked.length === 0) throw notFound();

        const row = await tx.learningDirection.findUniqueOrThrow({ where: { id } });
        if (row.slug !== null) {
          throw new ConflictException('A fixed learning direction cannot be deleted');
        }
        if ((await tx.topic.count({ where: { directionId: id } })) > 0) {
          throw new ConflictException(HAS_TOPICS);
        }
        // Sessions are history (sessions-api.md, D5): a direction that has them is kept.
        if ((await tx.learningSession.count({ where: { directionId: id } })) > 0) {
          throw new ConflictException(HAS_SESSIONS);
        }

        await tx.learningDirection.delete({ where: { id } });
        await this.activity.record(
          {
            actionType: 'DIRECTION_DELETED',
            entityType: 'learning_direction',
            entityId: id,
            description: `Deleted learning direction "${row.name}"`,
          },
          tx,
        );
      });
    } catch (error) {
      // Fallback for the RESTRICT foreign keys, should the checks above ever miss
      // (e.g. a session started at the very moment of the delete). The constraint
      // name tells which of the two it was.
      if (isPrismaError(error, 'P2003')) {
        const constraint = dbViolationOf(error)?.constraint ?? '';
        throw new ConflictException(constraint.startsWith('learning_sessions') ? HAS_SESSIONS : HAS_TOPICS);
      }
      if (isTransactionConflict(error)) {
        throw new ConflictException('This direction is being changed right now. Try again in a moment.');
      }
      throw error;
    }
  }

  private async withProgress(
    row: Parameters<typeof toDirectionResponse>[0],
  ): Promise<DirectionResponse> {
    const progress = await loadProgress(this.prisma, [row.id]);
    return toDirectionResponse(row, progress.get(row.id) ?? toProgress(undefined));
  }
}

function notFound(): NotFoundException {
  return new NotFoundException('Learning direction not found');
}
