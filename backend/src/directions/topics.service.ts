import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import type { Prisma, Topic } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toTopicResponse, type TopicResponse } from './directions.mapper.js';
import type {
  CreateTopicDto,
  MoveTopicDto,
  UpdateTopicDto,
} from './directions.schemas.js';
import { isTransactionConflict } from '../common/db-errors.js';
import { DSA_DIRECTION_SLUG } from '../dsa/dsa.constants.js';
import { dsaError, isPatternLinkViolation } from '../dsa/dsa.errors.js';
import { isPrismaError } from './prisma-errors.js';
import { insertAt, renumberChanges } from './topic-ordering.js';

type Tx = Prisma.TransactionClient;

const SIBLING_ORDER = [
  { sortOrder: 'asc' },
  { name: 'asc' },
  { id: 'asc' },
] satisfies Prisma.TopicOrderByWithRelationInput[];

@Injectable()
export class TopicsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async listForDirection(directionId: string): Promise<TopicResponse[]> {
    const direction = await this.prisma.learningDirection.findUnique({
      where: { id: directionId },
      select: { id: true },
    });
    if (direction === null) throw directionNotFound();

    const rows = await this.prisma.topic.findMany({
      where: { directionId },
      orderBy: SIBLING_ORDER,
    });
    return rows.map(toTopicResponse);
  }

  async get(id: string): Promise<TopicResponse> {
    const row = await this.prisma.topic.findUnique({ where: { id } });
    if (row === null) throw topicNotFound();
    return toTopicResponse(row);
  }

  async create(directionId: string, dto: CreateTopicDto): Promise<TopicResponse> {
    const parentTopicId = dto.parentTopicId ?? null;

    const row = await this.inLockedDirection(directionId, async (tx) => {
      // The topics of the DSA direction are its patterns; they have their own create route.
      if (await this.isDsaDirection(tx, directionId)) throw dsaError.topicsArePatterns();
      await this.assertParentUsable(tx, directionId, parentTopicId);
      await this.assertNameFree(tx, directionId, parentTopicId, dto.name);

      // Appended as the last sibling. Safe without a retry loop because the
      // direction lock serialises everyone who could pick the same number.
      const last = await tx.topic.aggregate({
        where: { directionId, parentTopicId },
        _max: { sortOrder: true },
      });
      const created = await tx.topic.create({
        data: {
          directionId,
          parentTopicId,
          name: dto.name,
          description: dto.description,
          difficulty: dto.difficulty,
          status: dto.status,
          sortOrder: last._max.sortOrder === null ? 0 : last._max.sortOrder + 1,
        },
      });
      await this.activity.record(
        {
          actionType: 'TOPIC_CREATED',
          entityType: 'topic',
          entityId: created.id,
          description: `Created topic "${created.name}"`,
        },
        tx,
      );
      return created;
    });
    return toTopicResponse(row);
  }

  async update(id: string, dto: UpdateTopicDto): Promise<TopicResponse> {
    const row = await this.inLockedTopic(id, async (tx, current) => {
      if (dto.name !== undefined && dto.name !== current.name) {
        await this.assertNameFree(tx, current.directionId, current.parentTopicId, dto.name, id);
      }

      const updated = await tx.topic.update({ where: { id }, data: dto });

      // Only a real status change is worth a line in Recent Activity; editing the
      // name or sending the same status again is not.
      if (dto.status !== undefined && dto.status !== current.status) {
        await this.activity.record(
          {
            actionType: 'TOPIC_STATUS_CHANGED',
            entityType: 'topic',
            entityId: id,
            description: `Changed status of topic "${updated.name}" from ${current.status} to ${updated.status}`,
            metadata: { from: current.status, to: updated.status },
          },
          tx,
        );
      }
      return updated;
    });
    return toTopicResponse(row);
  }

  async move(id: string, dto: MoveTopicDto): Promise<TopicResponse> {
    const row = await this.inLockedTopic(id, async (tx, topic) => {
      const { directionId } = topic;
      const newParentId = dto.parentTopicId;
      const parentChanged = newParentId !== topic.parentTopicId;

      // A DSA pattern is a root topic: nothing goes below it, and it goes below nothing.
      if (newParentId !== null && (await this.isDsaDirection(tx, directionId))) {
        throw dsaError.patternStaysTopLevel();
      }

      if (newParentId !== null) {
        // 409 and not 404: the topic exists, the request is just not allowed.
        if (newParentId === id) {
          throw new ConflictException('A topic cannot be moved below itself');
        }
        await this.assertParentUsable(tx, directionId, newParentId);
        if (await this.isDescendant(tx, id, newParentId)) {
          throw new ConflictException('A topic cannot be moved below one of its own subtopics');
        }
      }
      if (parentChanged) {
        await this.assertNameFree(tx, directionId, newParentId, topic.name, id);
      }

      // Current sibling list of the target parent, with the topic itself when it is
      // already there, so a same-place move can be recognised.
      const targetList = await tx.topic.findMany({
        where: { directionId, parentTopicId: newParentId },
        orderBy: SIBLING_ORDER,
        select: { id: true, sortOrder: true },
      });
      const others = targetList.filter((sibling) => sibling.id !== id);
      const { ids: newOrder, index } = insertAt(others, id, dto.position);

      if (!parentChanged && targetList.findIndex((sibling) => sibling.id === id) === index) {
        return topic;
      }

      const moved = await tx.topic.update({
        where: { id },
        data: { parentTopicId: newParentId, sortOrder: index },
      });

      const current = new Map(others.map((sibling) => [sibling.id, sibling.sortOrder]));
      await this.writeSortOrders(
        tx,
        renumberChanges(newOrder, current).filter((change) => change.id !== id),
      );

      if (parentChanged) {
        // The gap left behind in the old list is closed, so it stays 0..n-1.
        const oldList = await tx.topic.findMany({
          where: { directionId, parentTopicId: topic.parentTopicId },
          orderBy: SIBLING_ORDER,
          select: { id: true, sortOrder: true },
        });
        await this.writeSortOrders(
          tx,
          renumberChanges(
            oldList.map((sibling) => sibling.id),
            new Map(oldList.map((sibling) => [sibling.id, sibling.sortOrder])),
          ),
        );
      }
      return moved;
    });
    return toTopicResponse(row);
  }

  async remove(id: string): Promise<void> {
    try {
      await this.inLockedTopic(id, async (tx, topic) => {
        // A DSA pattern with problems stays. Checked first for a clear answer; the foreign key
        // (RESTRICT) is the final judge when a problem is linked at this very moment.
        const problemLinks = await tx.dsaPatternProblem.count({ where: { pattern: { topicId: id } } });
        if (problemLinks > 0) throw dsaError.patternHasProblems();

        // Refused (not cascaded): deleting a subtree by accident would be easy
        // and cannot be undone.
        if ((await tx.topic.count({ where: { parentTopicId: id } })) > 0) {
          throw new ConflictException('Delete or move its subtopics first');
        }
        // Sessions are history: they keep their time and lose only the topic (sessions-api.md, D5).
        // The foreign key stays RESTRICT, so any other way of deleting a topic fails loudly.
        // Written in SQL on purpose: nothing else about the sessions changes, and the direction
        // lock held here keeps new sessions from picking this topic meanwhile.
        await tx.$executeRaw`
          UPDATE learning_sessions SET topic_id = NULL, updated_at = now() WHERE topic_id = ${id}::uuid`;
        await tx.topic.delete({ where: { id } });
        await this.activity.record(
          {
            actionType: 'TOPIC_DELETED',
            entityType: 'topic',
            entityId: id,
            description: `Deleted topic "${topic.name}"`,
          },
          tx,
        );
      });
    } catch (error) {
      // Deleting the topic cascades to its pattern row, and a problem linked in the meantime
      // makes that fail on the pattern link's foreign key.
      if (isPatternLinkViolation(error)) throw dsaError.patternHasProblems();
      if (isPrismaError(error, 'P2003')) {
        throw new ConflictException('Delete or move its subtopics first');
      }
      throw error;
    }
  }

  /**
   * Every hierarchy write of one direction runs here, one after the other: the
   * row lock is held until the transaction ends. Without it two parallel moves
   * could each pass the cycle check and then together create a cycle, or two
   * creates could pick the same sort order.
   */
  private async inLockedDirection<T>(
    directionId: string,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM learning_directions WHERE id = ${directionId}::uuid FOR UPDATE`;
        if (locked.length === 0) throw directionNotFound();
        return work(tx);
      });
    } catch (error) {
      // Fallback: the sibling-name index is the final judge if two requests ever
      // slip past the check made under the lock.
      if (isPrismaError(error, 'P2002')) {
        throw new ConflictException('A topic with this name already exists here');
      }
      // A deadlock or timeout (for example against a session edit that locks the same
      // direction): nothing was changed, so the client may simply try again.
      if (isTransactionConflict(error)) {
        throw new ConflictException('This direction is being changed right now. Try again in a moment.');
      }
      throw error;
    }
  }

  /**
   * For routes that only know the topic id. The direction is read first just to
   * learn which row to lock (a topic never changes direction), then the topic
   * is read AGAIN under the lock, because it may have been deleted or changed
   * while this request was waiting.
   */
  private async inLockedTopic<T>(
    id: string,
    work: (tx: Tx, topic: Topic) => Promise<T>,
  ): Promise<T> {
    const probe = await this.prisma.topic.findUnique({
      where: { id },
      select: { directionId: true },
    });
    if (probe === null) throw topicNotFound();

    return this.inLockedDirection(probe.directionId, async (tx) => {
      const topic = await tx.topic.findUnique({ where: { id } });
      if (topic === null) throw topicNotFound();
      return work(tx, topic);
    });
  }

  /** Looked up by slug, not by name: the name is the user's to read, the slug is the identity. */
  private async isDsaDirection(tx: Tx, directionId: string): Promise<boolean> {
    const direction = await tx.learningDirection.findUnique({
      where: { id: directionId },
      select: { slug: true },
    });
    return direction?.slug === DSA_DIRECTION_SLUG;
  }

  /** 404 for a missing parent AND for one in another direction: do not reveal other directions' ids. */
  private async assertParentUsable(
    tx: Tx,
    directionId: string,
    parentTopicId: string | null,
  ): Promise<void> {
    if (parentTopicId === null) return;
    const parent = await tx.topic.findUnique({
      where: { id: parentTopicId },
      select: { directionId: true },
    });
    if (parent === null || parent.directionId !== directionId) {
      throw new NotFoundException('Parent topic not found');
    }
  }

  private async assertNameFree(
    tx: Tx,
    directionId: string,
    parentTopicId: string | null,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    const clash = await tx.topic.findFirst({
      where: {
        directionId,
        parentTopicId,
        name,
        ...(exceptId === undefined ? {} : { id: { not: exceptId } }),
      },
      select: { id: true },
    });
    if (clash !== null) {
      throw new ConflictException(`A topic named "${name}" already exists here`);
    }
  }

  /**
   * Is `candidateId` somewhere below `topicId`? The recursive CTE walks down
   * the tree level by level. UNION (not UNION ALL) drops repeated rows, so the
   * walk ends even if bad data ever contained a loop.
   */
  private async isDescendant(tx: Tx, topicId: string, candidateId: string): Promise<boolean> {
    const [row] = await tx.$queryRaw<{ found: boolean }[]>`
      WITH RECURSIVE descendants(id) AS (
        SELECT id FROM topics WHERE parent_topic_id = ${topicId}::uuid
        UNION
        SELECT t.id FROM topics t JOIN descendants d ON t.parent_topic_id = d.id
      )
      SELECT EXISTS (SELECT 1 FROM descendants WHERE id = ${candidateId}::uuid) AS found`;
    return row?.found === true;
  }

  /**
   * One statement for a whole list. Written in SQL on purpose: Prisma's update
   * would also bump updated_at, and a topic that was merely pushed down one
   * place has not been edited.
   */
  private async writeSortOrders(
    tx: Tx,
    changes: { id: string; sortOrder: number }[],
  ): Promise<void> {
    if (changes.length === 0) return;
    await tx.$executeRaw`
      UPDATE topics AS t SET sort_order = v.sort_order
      FROM unnest(${changes.map((c) => c.id)}::uuid[], ${changes.map((c) => c.sortOrder)}::int[])
        AS v(id, sort_order)
      WHERE t.id = v.id`;
  }
}

function directionNotFound(): NotFoundException {
  return new NotFoundException('Learning direction not found');
}

function topicNotFound(): NotFoundException {
  return new NotFoundException('Topic not found');
}
