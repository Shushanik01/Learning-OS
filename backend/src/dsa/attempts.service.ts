import { Inject, Injectable } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isPrismaError } from '../library/prisma-errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DSA_CLOCK, type DsaClock } from './dsa-clock.js';
import { ATTEMPT_DRIFT_MS } from './dsa.constants.js';
import { attemptLoggedEntry } from './dsa.activity.js';
import { dsaError, translateDsaError } from './dsa.errors.js';
import {
  PROBLEM_DETAIL_INCLUDE,
  toAttemptResponse,
  toProblemResponse,
  type DsaAttempt,
  type DsaAttemptCreated,
} from './dsa.mapper.js';
import type { CreateAttemptDto, UpdateAttemptDto } from './dsa.schemas.js';
import { nextStatus } from './next-status.js';
import { lockProblem } from './problem-lock.js';

/**
 * Attempts at DSA problems (contract: docs/architecture/dsa-api.md, sections 3 and 7).
 *
 * Logging an attempt also moves the problem's status, in the same transaction. The problem row
 * is locked first, so two attempts logged at the same moment are applied one after the other
 * and the second one sees the status the first one wrote.
 */
@Injectable()
export class AttemptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    @Inject(DSA_CLOCK) private readonly clock: DsaClock,
  ) {}

  async create(problemId: string, dto: CreateAttemptDto): Promise<DsaAttemptCreated> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockProblem(tx, problemId);

        const now = this.clock.now();
        const attemptedAt = dto.attemptedAt ?? now;
        // A little drift between the browser's clock and ours is fine; the future is not.
        if (attemptedAt.getTime() > now.getTime() + ATTEMPT_DRIFT_MS) throw dsaError.invalidAttemptTime();

        const problem = await tx.dsaProblem.findUniqueOrThrow({
          where: { id: problemId },
          select: { title: true, status: true },
        });
        // Both are read BEFORE the new attempt is inserted.
        const latest = await tx.dsaProblemAttempt.aggregate({
          where: { problemId },
          _max: { attemptedAt: true },
        });
        const earlierSolve = await tx.dsaProblemAttempt.findFirst({
          where: { problemId, result: 'SOLVED' },
          select: { id: true },
        });
        const wasSolved = problem.status === 'SOLVED' || problem.status === 'REVIEW' || earlierSolve !== null;
        const latestAt = latest._max.attemptedAt;

        const attempt = await tx.dsaProblemAttempt.create({
          data: {
            problemId,
            result: dto.result,
            attemptedAt,
            timeSpentSeconds: dto.timeSpentSeconds,
            approachNotes: dto.approachNotes,
            mistakes: dto.mistakes,
            solutionNotes: dto.solutionNotes,
          },
        });

        const status = nextStatus({
          current: problem.status,
          wasSolved,
          result: dto.result,
          // A tie counts as the latest: two attempts at the same moment, the newer entry wins.
          isLatest: latestAt === null || attemptedAt.getTime() >= latestAt.getTime(),
        });
        // Written only when it changes: that also keeps `updated_at` meaning "last edited".
        if (status !== problem.status) {
          await tx.dsaProblem.update({ where: { id: problemId }, data: { status } });
        }

        await this.activity.record(
          attemptLoggedEntry({
            problemId,
            title: problem.title,
            attemptId: attempt.id,
            result: attempt.result,
            timeSpentSeconds: dto.timeSpentSeconds ?? null,
            statusFrom: problem.status,
            statusTo: status,
          }),
          tx,
        );

        const row = await tx.dsaProblem.findUniqueOrThrow({
          where: { id: problemId },
          include: PROBLEM_DETAIL_INCLUDE,
        });
        return { attempt: toAttemptResponse(attempt), problem: toProblemResponse(row) };
      });
    } catch (error) {
      throw translateDsaError(error);
    }
  }

  /** Only the time spent and the notes can change: the result and the time are fixed (D6). */
  async update(id: string, dto: UpdateAttemptDto): Promise<DsaAttempt> {
    const data: Prisma.DsaProblemAttemptUpdateInput = {
      timeSpentSeconds: dto.timeSpentSeconds,
      approachNotes: dto.approachNotes,
      mistakes: dto.mistakes,
      solutionNotes: dto.solutionNotes,
    };
    try {
      return toAttemptResponse(await this.prisma.dsaProblemAttempt.update({ where: { id }, data }));
    } catch (error) {
      if (isPrismaError(error, 'P2025')) throw dsaError.attemptNotFound();
      throw translateDsaError(error);
    }
  }

  /** The problem's status is not touched (D6): the owner can fix it by hand. */
  async remove(id: string): Promise<void> {
    try {
      await this.prisma.dsaProblemAttempt.delete({ where: { id } });
    } catch (error) {
      if (isPrismaError(error, 'P2025')) throw dsaError.attemptNotFound();
      throw translateDsaError(error);
    }
  }
}
