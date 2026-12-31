import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toSummaryResponse, type AttemptTotalsRow, type DsaSummary, type ProblemGroupRow } from './dsa.mapper.js';

/** The numbers at the top of the DSA page (contract section 4). */
@Injectable()
export class SummaryService {
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<DsaSummary> {
    // Two aggregate queries in one repeatable-read transaction: both see the same snapshot, so
    // "solved problems" and "attempts" never describe two different moments.
    const [groups, totals] = await this.prisma.$transaction(
      [
        // One row per (difficulty, status): at most 12 rows, however many problems there are.
        this.prisma.$queryRaw<ProblemGroupRow[]>`
          SELECT difficulty::text AS difficulty, status::text AS status, COUNT(*)::int AS count
          FROM dsa_problems
          GROUP BY difficulty, status`,
        this.prisma.$queryRaw<AttemptTotalsRow[]>`
          SELECT COUNT(*)::int AS total,
                 COUNT(*) FILTER (WHERE result = 'SOLVED')::int AS solved,
                 COUNT(*) FILTER (WHERE result = 'FAILED')::int AS failed,
                 COALESCE(SUM(time_spent_seconds), 0)::bigint AS time_spent_seconds
          FROM dsa_problem_attempts`,
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    // An aggregate without GROUP BY always returns exactly one row.
    const row = totals[0] ?? { total: 0, solved: 0, failed: 0, time_spent_seconds: 0 };
    return toSummaryResponse(groups, row);
  }
}
