import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { mergeDirectionIds } from './link-refs.js';

type Db = PrismaService | Prisma.TransactionClient;

/** The three optional arrays of a note/resource request. `undefined` = not sent. */
export interface LinkInput {
  directionIds?: string[];
  topicIds?: string[];
  tagIds?: string[];
}

/** Final id sets to store. `undefined` means "leave this set as it is". */
export type ResolvedLinks = LinkInput;

/** What a note/resource is linked to right now (empty for a brand new one). */
export interface CurrentLinks {
  directionIds: readonly string[];
  topicIds: readonly string[];
}

const NOTHING_LINKED: CurrentLinks = { directionIds: [], topicIds: [] };

@Injectable()
export class LinksService {
  /**
   * Checks that every linked id exists (404 otherwise) and applies the linking rule
   * (SRS 3.5), so that it holds after EVERY write:
   *
   *   stored directions = (requested directionIds, or the current directions when
   *                        none were sent)
   *                       + directions of the EFFECTIVE topics (requested topicIds,
   *                        or the current topics when none were sent)
   *
   * So even `PATCH { directionIds: [X] }` keeps the direction of a topic that stays
   * linked: the topic's direction cannot be removed while the topic is linked.
   *
   * It only reads: the caller writes inside the same transaction, so a 404 here
   * leaves nothing behind.
   */
  async resolve(
    db: Db,
    input: LinkInput,
    current: CurrentLinks = NOTHING_LINKED,
  ): Promise<ResolvedLinks> {
    const { directionIds, topicIds, tagIds } = input;

    // Only needed when the direction set is going to be written. A request that touches
    // neither directions nor topics (e.g. only tagIds) leaves both sets as they are.
    let finalDirectionIds: string[] | undefined;
    if (directionIds !== undefined || topicIds !== undefined) {
      const effectiveTopicIds = topicIds ?? current.topicIds;
      const topicDirectionIds = await this.directionsOfTopics(db, effectiveTopicIds, topicIds !== undefined);
      finalDirectionIds = mergeDirectionIds(directionIds ?? current.directionIds, topicDirectionIds);
    }

    // Directions added only through topics exist by definition (foreign key), so
    // only the ids the client sent need checking. Count instead of loading rows:
    // the schema already de-duplicated the ids.
    if (directionIds !== undefined && directionIds.length > 0) {
      const found = await db.learningDirection.count({ where: { id: { in: directionIds } } });
      if (found !== directionIds.length) {
        throw new NotFoundException('One or more directions do not exist');
      }
    }
    if (tagIds !== undefined && tagIds.length > 0) {
      const found = await db.tag.count({ where: { id: { in: tagIds } } });
      if (found !== tagIds.length) {
        throw new NotFoundException('One or more tags do not exist');
      }
    }

    return { directionIds: finalDirectionIds, topicIds, tagIds };
  }

  /**
   * `fromClient` topics may not exist (404). The current topics do exist, but a
   * concurrent delete is harmless: the topic simply contributes no direction.
   */
  private async directionsOfTopics(
    db: Db,
    topicIds: readonly string[],
    fromClient: boolean,
  ): Promise<string[]> {
    if (topicIds.length === 0) return [];
    const topics = await db.topic.findMany({
      where: { id: { in: [...topicIds] } },
      select: { directionId: true },
    });
    if (fromClient && topics.length !== topicIds.length) {
      throw new NotFoundException('One or more topics do not exist');
    }
    return topics.map((topic) => topic.directionId);
  }
}
