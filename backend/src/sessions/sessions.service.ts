import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Page } from '../library/library.schemas.js';
import { pageWindow } from '../library/list-query.js';
import { isPrismaError } from '../library/prisma-errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { activeDurationSeconds } from './active-duration.js';
import { formatDurationText } from './duration-text.js';
import { SESSION_CLOCK, type SessionClock } from './session-clock.js';
import {
  isOneOpenViolation,
  isOverlapViolation,
  isTransactionConflict,
  sessionsError,
} from './sessions.errors.js';
import {
  SESSION_INCLUDE,
  toSessionResponse,
  type SessionResponse,
  type SessionRow,
} from './sessions.mapper.js';
import type {
  CreateManualSessionDto,
  SessionListQuery,
  StartSessionDto,
  StopSessionDto,
  UpdateSessionDto,
} from './sessions.schemas.js';

type Tx = Prisma.TransactionClient;

export interface ActiveSessionResponse {
  session: SessionResponse | null;
  /** The clock's "now", so the browser can correct its own clock. */
  serverTime: string;
}

export interface SessionPage extends Page<SessionResponse> {
  /** Sum of durationSeconds over ALL rows matching the filter, not only this page. */
  totalSeconds: number;
}

/** A moment is never earlier than `floor`: protects the CHECKs if the system clock steps back. */
function notBefore(moment: Date, floor: Date): Date {
  return moment.getTime() < floor.getTime() ? floor : moment;
}

/**
 * Learning sessions (contract: docs/architecture/sessions-api.md).
 *
 * Rules that make it safe:
 *  - One clock: every timestamp comes from SESSION_CLOCK and is written by this service.
 *  - The open session is a row with ended_at IS NULL; the timer is rebuilt from timestamps.
 *  - Changes of one session lock its row first (SELECT ... FOR UPDATE), then check its state,
 *    so a double-clicked Stop gives one 200 and one 409.
 *  - "One open session" and "no overlap" are decided by the database (a partial unique index
 *    and an exclusion constraint). The checks here only give friendlier answers in the
 *    ordinary case; when two requests race, the constraint error is turned into the same 409.
 */
@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    @Inject(SESSION_CLOCK) private readonly clock: SessionClock,
  ) {}

  // ------------------------------------------------------------------ reads

  async active(): Promise<ActiveSessionResponse> {
    const row = await this.prisma.learningSession.findFirst({
      where: { endedAt: null },
      include: SESSION_INCLUDE,
    });
    return {
      session: row === null ? null : toSessionResponse(row),
      serverTime: this.clock.now().toISOString(),
    };
  }

  async get(id: string): Promise<SessionResponse> {
    const row = await this.prisma.learningSession.findUnique({ where: { id }, include: SESSION_INCLUDE });
    if (row === null) throw sessionNotFound();
    return toSessionResponse(row);
  }

  async list(query: SessionListQuery): Promise<SessionPage> {
    // History shows finished sessions only; the open one belongs to the timer bar.
    const where: Prisma.LearningSessionWhereInput = {
      endedAt: { not: null },
      startedAt: query.from === undefined && query.to === undefined ? undefined : { gte: query.from, lt: query.to },
      directionId: query.directionId,
      topicId: query.topicId,
      sessionType: query.type,
    };
    // One transaction with a repeatable-read snapshot: the count, the total and the page see
    // the same rows even if a session is stopped or deleted in between, and the three queries
    // run one after another on one connection.
    const [total, sum, rows] = await this.prisma.$transaction(
      [
        this.prisma.learningSession.count({ where }),
        this.prisma.learningSession.aggregate({ where, _sum: { durationSeconds: true } }),
        this.prisma.learningSession.findMany({
          where,
          // The id breaks ties, so a page boundary never repeats or skips a session.
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
          ...pageWindow(query.page, query.pageSize),
          include: SESSION_INCLUDE,
        }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return {
      items: rows.map(toSessionResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalSeconds: Number(sum._sum.durationSeconds ?? 0n),
    };
  }

  // ------------------------------------------------------------ timer actions

  async start(dto: StartSessionDto): Promise<SessionResponse> {
    return this.write(
      () =>
        this.prisma.$transaction(async (tx) => {
          await this.assertReferences(tx, dto.directionId, dto.topicId ?? null);

          // The friendly answer. Two simultaneous starts can both pass this check;
          // the unique index then lets only one of them in.
          const open = await tx.learningSession.findFirst({ where: { endedAt: null }, select: { id: true } });
          if (open !== null) throw sessionsError.alreadyActive();

          const row = await tx.learningSession.create({
            data: {
              directionId: dto.directionId,
              topicId: dto.topicId ?? null,
              sessionType: 'TIMER',
              title: dto.title,
              notes: dto.notes,
              startedAt: this.clock.now(),
            },
            include: SESSION_INCLUDE,
          });
          return toSessionResponse(row);
        }),
      { starting: true },
    );
  }

  async pause(id: string): Promise<SessionResponse> {
    return this.inLockedSession(id, async (tx, session) => {
      if (session.endedAt !== null || session.pauses.some((pause) => pause.resumedAt === null)) {
        throw sessionsError.notRunning();
      }
      // After the lock, so a pause never gets a time earlier than the previous resume.
      const lastResume = session.pauses.reduce(
        (latest, pause) => (pause.resumedAt !== null && pause.resumedAt > latest ? pause.resumedAt : latest),
        session.startedAt,
      );
      const pausedAt = notBefore(this.clock.now(), lastResume);
      await tx.learningSessionPause.create({ data: { sessionId: id, pausedAt } });
      // The session itself changed state, so its "last changed" time moves too.
      await tx.learningSession.update({ where: { id }, data: { updatedAt: pausedAt } });
      return this.reload(tx, id);
    });
  }

  async resume(id: string): Promise<SessionResponse> {
    return this.inLockedSession(id, async (tx, session) => {
      const openPause = session.pauses.find((pause) => pause.resumedAt === null);
      if (session.endedAt !== null || openPause === undefined) throw sessionsError.notPaused();

      const resumedAt = notBefore(this.clock.now(), openPause.pausedAt);
      await tx.learningSessionPause.updateMany({
        where: { sessionId: id, resumedAt: null },
        data: { resumedAt },
      });
      await tx.learningSession.update({ where: { id }, data: { updatedAt: resumedAt } });
      return this.reload(tx, id);
    });
  }

  async stop(id: string, dto: StopSessionDto): Promise<SessionResponse> {
    return this.inLockedSession(id, async (tx, session) => {
      if (session.endedAt !== null) throw sessionsError.alreadyCompleted();

      const now = this.clock.now();
      // Stopping "now" is always valid; an explicit time must lie between the start and now.
      const endedAt = dto.endedAt ?? notBefore(now, session.startedAt);
      if (endedAt < session.startedAt || endedAt > now) throw sessionsError.invalidEndTime();

      // "I actually stopped at 19:30": whatever happened after that never happened.
      // Pauses that begin at or after the end are removed; a pause still open (or still
      // running) at the end is closed at the end.
      await tx.learningSessionPause.deleteMany({ where: { sessionId: id, pausedAt: { gte: endedAt } } });
      await tx.learningSessionPause.updateMany({
        where: { sessionId: id, OR: [{ resumedAt: null }, { resumedAt: { gt: endedAt } }] },
        data: { resumedAt: endedAt },
      });
      const pauses = await tx.learningSessionPause.findMany({
        where: { sessionId: id },
        select: { pausedAt: true, resumedAt: true },
      });

      const durationSeconds = activeDurationSeconds({ startedAt: session.startedAt, endedAt, pauses });
      const row = await tx.learningSession.update({
        where: { id },
        data: { endedAt, durationSeconds },
        include: SESSION_INCLUDE,
      });

      await this.activity.record(
        {
          actionType: 'SESSION_COMPLETED',
          entityType: 'learning_session',
          entityId: id,
          description: `Completed a ${formatDurationText(durationSeconds)} session in ${row.direction.name}`,
          metadata: activityMetadata(row.sessionType, durationSeconds, row.directionId, row.topicId),
        },
        tx,
      );
      return toSessionResponse(row);
    });
  }

  // --------------------------------------------------------- manual sessions

  async createManual(dto: CreateManualSessionDto): Promise<SessionResponse> {
    // The same minute-to-second rule the database CHECK expects: exactly end - start.
    const durationSeconds = dto.durationMinutes * 60;
    const endedAt = new Date(dto.startedAt.getTime() + durationSeconds * 1000);

    return this.write(() =>
      this.prisma.$transaction(async (tx) => {
        await this.assertReferences(tx, dto.directionId, dto.topicId ?? null);
        if (endedAt > this.clock.now()) throw sessionsError.invalidTimeRange();

        const row = await tx.learningSession.create({
          data: {
            directionId: dto.directionId,
            topicId: dto.topicId ?? null,
            sessionType: 'MANUAL',
            title: dto.title,
            notes: dto.notes,
            startedAt: dto.startedAt,
            endedAt,
            durationSeconds,
          },
          include: SESSION_INCLUDE,
        });
        await this.activity.record(
          {
            actionType: 'SESSION_LOGGED',
            entityType: 'learning_session',
            entityId: row.id,
            description: `Logged a ${formatDurationText(durationSeconds)} session in ${row.direction.name}`,
            metadata: activityMetadata(row.sessionType, durationSeconds, row.directionId, row.topicId),
          },
          tx,
        );
        return toSessionResponse(row);
      }),
    );
  }

  async update(id: string, dto: UpdateSessionDto): Promise<SessionResponse> {
    const changesReferences = dto.directionId !== undefined || dto.topicId !== undefined;

    // Lock order matters. TopicsService.remove locks the direction and then the sessions of the
    // topic; if this edit locked the session first and the direction second, the two could wait
    // for each other (a deadlock). So the direction is locked FIRST here too. To know which
    // one, the session's current direction is read once without a lock.
    let probedDirectionId: string | undefined;
    if (changesReferences) {
      const probe = await this.prisma.learningSession.findUnique({ where: { id }, select: { directionId: true } });
      if (probe === null) throw sessionNotFound();
      probedDirectionId = probe.directionId;
    }
    const lockDirectionId = dto.directionId ?? probedDirectionId;

    return this.inLockedSession(id, async (tx, session) => {
      // Another edit moved the session to a direction we did not lock. Rare: ask for a retry.
      if (changesReferences && dto.directionId === undefined && session.directionId !== probedDirectionId) {
        throw sessionsError.busy();
      }
      const data: Prisma.LearningSessionUncheckedUpdateInput = {
        title: dto.title,
        notes: dto.notes,
      };

      // Times: only MANUAL sessions. A timer session's times come from the timer itself.
      if (dto.startedAt !== undefined || dto.durationMinutes !== undefined) {
        if (session.sessionType === 'TIMER') throw sessionsError.timerTimesLocked();
        const startedAt = dto.startedAt ?? session.startedAt;
        // A manual session always has a duration; `startedAt` alone keeps it.
        const seconds =
          dto.durationMinutes !== undefined ? dto.durationMinutes * 60 : Number(session.durationSeconds);
        const endedAt = new Date(startedAt.getTime() + seconds * 1000);
        if (endedAt > this.clock.now()) throw sessionsError.invalidTimeRange();
        data.startedAt = startedAt;
        data.endedAt = endedAt;
        data.durationSeconds = seconds;
      }

      // Direction and topic. Changing the direction without naming a topic clears the topic,
      // because the old topic belongs to the old direction.
      if (dto.directionId !== undefined || dto.topicId !== undefined) {
        const directionId = dto.directionId ?? session.directionId;
        const topicId =
          dto.topicId !== undefined ? dto.topicId : directionId === session.directionId ? session.topicId : null;
        await this.assertReferences(tx, directionId, topicId);
        data.directionId = directionId;
        data.topicId = topicId;
      }

      const row = await tx.learningSession.update({ where: { id }, data, include: SESSION_INCLUDE });
      return toSessionResponse(row);
    }, lockDirectionId);
  }

  async remove(id: string): Promise<void> {
    await this.inLockedSession(id, async (tx, session) => {
      const open = session.endedAt === null;
      const durationSeconds = session.durationSeconds === null ? null : Number(session.durationSeconds);
      // Pauses go with it (ON DELETE CASCADE).
      await tx.learningSession.delete({ where: { id } });
      await this.activity.record(
        {
          actionType: open ? 'SESSION_DISCARDED' : 'SESSION_DELETED',
          entityType: 'learning_session',
          entityId: id,
          description: open
            ? `Discarded a running session in ${session.direction.name}`
            : `Deleted a ${formatDurationText(durationSeconds ?? 0)} session in ${session.direction.name}`,
          metadata: activityMetadata(session.sessionType, durationSeconds, session.directionId, session.topicId),
        },
        tx,
      );
    });
  }

  // ----------------------------------------------------------------- helpers

  /**
   * Runs `work` in a transaction that first locks the session row. Everyone who changes the
   * same session waits here, and the state is read AFTER the lock, so it is never stale.
   * If the row is deleted while this request waits, the lock finds nothing: 404.
   */
  private async inLockedSession<T>(
    id: string,
    work: (tx: Tx, session: SessionRow) => Promise<T>,
    /** Lock this direction (shared) BEFORE the session row; see update(). */
    lockDirectionFirst?: string,
  ): Promise<T> {
    return this.write(() =>
      this.prisma.$transaction(async (tx) => {
        if (lockDirectionFirst !== undefined) {
          const direction = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM learning_directions WHERE id = ${lockDirectionFirst}::uuid FOR SHARE`;
          if (direction.length === 0) throw new NotFoundException('Learning direction not found');
        }
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM learning_sessions WHERE id = ${id}::uuid FOR UPDATE`;
        if (locked.length === 0) throw sessionNotFound();
        const session = await tx.learningSession.findUniqueOrThrow({ where: { id }, include: SESSION_INCLUDE });
        return work(tx, session);
      }),
    );
  }

  private async reload(tx: Tx, id: string): Promise<SessionResponse> {
    return toSessionResponse(await tx.learningSession.findUniqueOrThrow({ where: { id }, include: SESSION_INCLUDE }));
  }

  /**
   * The direction exists, and the topic (when given) exists and belongs to it. The direction
   * row is locked FOR SHARE until the transaction ends: other sessions can still use it, but
   * TopicsService.remove (which locks the direction FOR UPDATE) has to wait, so a topic
   * cannot vanish between this check and the write.
   */
  private async assertReferences(tx: Tx, directionId: string, topicId: string | null): Promise<void> {
    const direction = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM learning_directions WHERE id = ${directionId}::uuid FOR SHARE`;
    if (direction.length === 0) throw new NotFoundException('Learning direction not found');

    if (topicId === null) return;
    const topic = await tx.topic.findUnique({ where: { id: topicId }, select: { directionId: true } });
    // 404 for a topic of another direction too: do not reveal other directions' ids.
    if (topic === null || topic.directionId !== directionId) throw new NotFoundException('Topic not found');
  }

  /** Runs a write and turns database conflicts into the contract's errors. */
  private async write<T>(work: () => Promise<T>, options: { starting?: boolean } = {}): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw await this.translate(error, options.starting === true);
    }
  }

  private async hasOpenSession(): Promise<boolean> {
    const open = await this.prisma.learningSession.findFirst({ where: { endedAt: null }, select: { id: true } });
    return open !== null;
  }

  private async translate(error: unknown, starting: boolean): Promise<unknown> {
    if (isOneOpenViolation(error)) return sessionsError.alreadyActive();
    if (isOverlapViolation(error)) {
      // Two open sessions also overlap each other, so a racing start can be reported by the
      // exclusion constraint instead of the unique index. The user cares about the cause.
      if (starting && (await this.hasOpenSession())) return sessionsError.alreadyActive();
      return sessionsError.overlap();
    }
    // The direction or topic was deleted at the very moment of the write (foreign key).
    if (isPrismaError(error, 'P2003')) return new NotFoundException('Learning direction or topic not found');
    if (isTransactionConflict(error)) {
      // Racing starts can also end as a deadlock or timeout; if the other start won, say so.
      if (starting && (await this.hasOpenSession())) return sessionsError.alreadyActive();
      return sessionsError.busy();
    }
    return error;
  }
}

function sessionNotFound(): NotFoundException {
  return new NotFoundException('Learning session not found');
}

/** Small facts only: never the title or the notes (contract, section 9). */
function activityMetadata(
  type: string,
  durationSeconds: number | null,
  directionId: string,
  topicId: string | null,
): Prisma.InputJsonValue {
  return { type, durationSeconds, directionId, topicId };
}
