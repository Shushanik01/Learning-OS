import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Only actions worth showing in the Dashboard's Recent Activity (SRS 11, 16).
 * Ordinary edits are not logged: they would bury the interesting events.
 */
export type ActivityAction =
  | 'DIRECTION_CREATED'
  | 'DIRECTION_DELETED'
  | 'TOPIC_CREATED'
  | 'TOPIC_DELETED'
  | 'TOPIC_STATUS_CHANGED'
  | 'NOTE_CREATED'
  | 'NOTE_DELETED'
  | 'RESOURCE_CREATED'
  | 'RESOURCE_DELETED'
  | 'FILE_UPLOADED'
  | 'FILE_DELETED'
  | 'SESSION_COMPLETED'
  | 'SESSION_LOGGED'
  | 'SESSION_DELETED'
  | 'SESSION_DISCARDED'
  | 'DSA_PATTERN_CREATED'
  | 'DSA_PROBLEM_CREATED'
  | 'DSA_PROBLEM_DELETED'
  | 'DSA_PROBLEM_STATUS_CHANGED'
  | 'DSA_ATTEMPT_LOGGED';

export type ActivityEntity =
  | 'learning_direction'
  | 'topic'
  | 'note'
  | 'resource'
  | 'note_file'
  | 'resource_file'
  | 'learning_session'
  | 'dsa_pattern'
  | 'dsa_problem';

export interface ActivityEntry {
  actionType: ActivityAction;
  entityType: ActivityEntity;
  entityId: string;
  /** Short English sentence with the name or title, e.g. `Created topic "Graphs"`. */
  description: string;
  /** Small facts only (e.g. `{ from, to }`). Never note content, URLs or descriptions. */
  metadata?: Prisma.InputJsonValue;
}

type Db = PrismaService | Prisma.TransactionClient;

const MAX_DESCRIPTION = 500;

@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Pass the transaction client (`tx`) when the change runs in a transaction:
   * then the log row is committed or rolled back together with the change, and
   * the history never mentions something that did not happen.
   */
  async record(entry: ActivityEntry, db: Db = this.prisma): Promise<void> {
    await db.activityLog.create({
      data: {
        actionType: entry.actionType,
        entityType: entry.entityType,
        entityId: entry.entityId,
        description: entry.description.slice(0, MAX_DESCRIPTION),
        metadata: entry.metadata,
      },
    });
  }
}
