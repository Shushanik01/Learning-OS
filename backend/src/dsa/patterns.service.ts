import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import { isTransactionConflict } from '../common/db-errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { isPrismaError } from '../library/prisma-errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DSA_DIRECTION_SLUG } from './dsa.constants.js';
import { patternCreatedEntry } from './dsa.activity.js';
import { toPatternResponse, type DsaPattern, type PatternRow } from './dsa.mapper.js';
import type { CreatePatternDto } from './dsa.schemas.js';

type Db = PrismaService | Prisma.TransactionClient;

/**
 * DSA patterns. A pattern IS a topic of the fixed "dsa" direction (decision D4): its name,
 * description and order live on the topic. Renaming, reordering and deleting use the topic
 * routes; only the creation (topic + `dsa_patterns` row together) and the counts live here.
 */
@Injectable()
export class PatternsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(): Promise<DsaPattern[]> {
    return this.query(this.prisma);
  }

  async create(dto: CreatePatternDto): Promise<DsaPattern> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // The same lock as every topic write of this direction (TopicsService), so two
        // creations cannot pick the same sortOrder and a move cannot slip in between.
        const direction = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM learning_directions WHERE slug = ${DSA_DIRECTION_SLUG} FOR UPDATE`;
        const directionId = direction[0]?.id;
        if (directionId === undefined) throw new NotFoundException('Learning direction not found');

        const clash = await tx.topic.findFirst({
          where: { directionId, parentTopicId: null, name: dto.name },
          select: { id: true },
        });
        if (clash !== null) throw nameClash(dto.name);

        // Appended as the last pattern.
        const last = await tx.topic.aggregate({
          where: { directionId, parentTopicId: null },
          _max: { sortOrder: true },
        });
        const topic = await tx.topic.create({
          data: {
            directionId,
            name: dto.name,
            description: dto.description,
            sortOrder: last._max.sortOrder === null ? 0 : last._max.sortOrder + 1,
            // The pattern row is created together with its topic, never alone.
            dsaPattern: { create: {} },
          },
          include: { dsaPattern: { select: { id: true } } },
        });
        const patternId = topic.dsaPattern?.id;
        if (patternId === undefined) throw new Error('The pattern row was not created');

        await this.activity.record(patternCreatedEntry(patternId, topic.id, topic.name), tx);
        const [created] = await this.query(tx, patternId);
        if (created === undefined) throw new Error('The new pattern could not be read');
        return created;
      });
    } catch (error) {
      // The sibling-name index is the final judge if two requests ever pass the check above.
      if (isPrismaError(error, 'P2002')) throw nameClash(dto.name);
      if (isTransactionConflict(error)) {
        throw new ConflictException('This direction is being changed right now. Try again in a moment.');
      }
      throw error;
    }
  }

  /**
   * The patterns with their counts, in one SQL statement so the numbers agree with each other.
   * A problem in three patterns counts once in each of them. Solved = SOLVED + REVIEW.
   */
  private async query(db: Db, onlyId?: string): Promise<DsaPattern[]> {
    const where = onlyId === undefined ? Prisma.empty : Prisma.sql`WHERE dp.id = ${onlyId}::uuid`;
    const rows = await db.$queryRaw<PatternRow[]>`
      SELECT dp.id,
             dp.topic_id,
             t.name,
             t.description,
             t.sort_order,
             COUNT(p.id)::int AS problem_count,
             COUNT(p.id) FILTER (WHERE p.status IN ('SOLVED', 'REVIEW'))::int AS solved_count,
             COUNT(p.id) FILTER (WHERE p.status = 'REVIEW')::int AS review_count
      FROM dsa_patterns dp
      JOIN topics t ON t.id = dp.topic_id
      LEFT JOIN dsa_pattern_problems pp ON pp.pattern_id = dp.id
      LEFT JOIN dsa_problems p ON p.id = pp.problem_id
      ${where}
      GROUP BY dp.id, t.id
      ORDER BY t.sort_order, t.name, dp.id`;
    return rows.map(toPatternResponse);
  }
}

function nameClash(name: string): ConflictException {
  // The same message as TopicsService, because it is the same rule.
  return new ConflictException(`A topic named "${name}" already exists here`);
}
