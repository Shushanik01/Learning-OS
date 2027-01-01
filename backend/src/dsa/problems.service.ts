import { Injectable } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Page } from '../library/library.schemas.js';
import { pageWindow } from '../library/list-query.js';
import { containsText } from '../library/search.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { problemCreatedEntry, problemDeletedEntry, problemStatusChangedEntry } from './dsa.activity.js';
import { dsaError, translateDsaError } from './dsa.errors.js';
import {
  PROBLEM_DETAIL_INCLUDE,
  PROBLEM_SUMMARY_INCLUDE,
  toProblemResponse,
  toProblemSummary,
  type DsaProblem,
  type DsaProblemSummary,
} from './dsa.mapper.js';
import type { CreateProblemDto, ProblemListQuery, UpdateProblemDto } from './dsa.schemas.js';
import { lockProblem } from './problem-lock.js';

type Tx = Prisma.TransactionClient;
type Link = { patternId: string; isPrimary: boolean };

/**
 * DSA problems (contract: docs/architecture/dsa-api.md).
 *
 * Rules that make it safe:
 *  - Every change of one problem locks its row first (SELECT ... FOR UPDATE).
 *  - "Exactly one primary pattern per problem" is the unique partial index; "at least one
 *    pattern" is decided here, because every write goes through this service.
 *  - The title rule (one title, whatever the case) is the database's unique index; the
 *    violation is turned into 409 PROBLEM_TITLE_TAKEN.
 */
@Injectable()
export class ProblemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  // ------------------------------------------------------------------ reads

  async list(query: ProblemListQuery): Promise<Page<DsaProblemSummary>> {
    const problemWhere: Prisma.DsaProblemWhereInput = {
      status: query.status,
      difficulty: query.difficulty,
      // Empty `search` means no search.
      ...(query.search && {
        OR: [{ title: containsText(query.search) }, { platform: containsText(query.search) }],
      }),
    };
    const window = pageWindow(query.page, query.pageSize);

    // One transaction with a repeatable-read snapshot: the count and the page see the same rows.
    const options = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead };

    if (query.patternId !== undefined) {
      // Inside one pattern the order is the pattern's own (sort_order), which lives on the link
      // row, so the query starts from the links.
      const where: Prisma.DsaPatternProblemWhereInput = { patternId: query.patternId, problem: problemWhere };
      const [total, links] = await this.prisma.$transaction(
        [
          this.prisma.dsaPatternProblem.count({ where }),
          this.prisma.dsaPatternProblem.findMany({
            where,
            orderBy: [{ sortOrder: 'asc' }, { problem: { title: 'asc' } }, { problemId: 'asc' }],
            ...window,
            include: { problem: { include: PROBLEM_SUMMARY_INCLUDE } },
          }),
        ],
        options,
      );
      return { items: links.map((link) => toProblemSummary(link.problem)), total, ...pageInfo(query) };
    }

    const [total, rows] = await this.prisma.$transaction(
      [
        this.prisma.dsaProblem.count({ where: problemWhere }),
        this.prisma.dsaProblem.findMany({
          where: problemWhere,
          // The id breaks ties, so a page boundary never repeats or skips a problem.
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...window,
          include: PROBLEM_SUMMARY_INCLUDE,
        }),
      ],
      options,
    );
    return { items: rows.map(toProblemSummary), total, ...pageInfo(query) };
  }

  async get(id: string): Promise<DsaProblem> {
    return this.load(this.prisma, id);
  }

  // ----------------------------------------------------------------- writes

  async create(dto: CreateProblemDto): Promise<DsaProblem> {
    return this.write(() =>
      this.prisma.$transaction(async (tx) => {
        await this.assertPatternsExist(tx, dto.patternIds);

        const problem = await tx.dsaProblem.create({
          data: {
            title: dto.title,
            difficulty: dto.difficulty,
            status: dto.status,
            description: dto.description,
            platform: dto.platform,
            problemUrl: dto.problemUrl,
            solutionUrl: dto.solutionUrl,
          },
        });
        await this.addLinks(tx, problem.id, dto.patternIds, dto.primaryPatternId);
        await this.activity.record(problemCreatedEntry(problem.id, problem.title, problem.difficulty), tx);
        return this.load(tx, problem.id);
      }),
    );
  }

  async update(id: string, dto: UpdateProblemDto): Promise<DsaProblem> {
    return this.write(() =>
      this.prisma.$transaction(async (tx) => {
        await lockProblem(tx, id);
        const current = await tx.dsaProblem.findUniqueOrThrow({
          where: { id },
          select: { status: true, patterns: { select: { patternId: true, isPrimary: true } } },
        });

        await this.changeLinks(tx, id, current.patterns, dto);
        // The links live in another table. When a PATCH changes only them, every field below is
        // undefined and Prisma skips the UPDATE, so `updated_at` would not move. Set it by hand.
        const linksTouched = dto.patternIds !== undefined || dto.primaryPatternId !== undefined;

        const updated = await tx.dsaProblem.update({
          where: { id },
          data: {
            ...(linksTouched && { updatedAt: new Date() }),
            title: dto.title,
            difficulty: dto.difficulty,
            status: dto.status,
            description: dto.description,
            platform: dto.platform,
            problemUrl: dto.problemUrl,
            solutionUrl: dto.solutionUrl,
          },
        });

        // Only a real change of status is worth a line in Recent Activity.
        if (dto.status !== undefined && dto.status !== current.status) {
          await this.activity.record(problemStatusChangedEntry(id, updated.title, current.status, dto.status), tx);
        }
        return this.load(tx, id);
      }),
    );
  }

  async remove(id: string): Promise<void> {
    await this.write(() =>
      this.prisma.$transaction(async (tx) => {
        await lockProblem(tx, id);
        const problem = await tx.dsaProblem.findUniqueOrThrow({
          where: { id },
          select: { title: true, _count: { select: { attempts: true } } },
        });
        // Attempts and pattern links go with it (ON DELETE CASCADE).
        await tx.dsaProblem.delete({ where: { id } });
        await this.activity.record(problemDeletedEntry(id, problem.title, problem._count.attempts), tx);
      }),
    );
  }

  // ---------------------------------------------------------------- helpers

  private async load(db: PrismaService | Tx, id: string): Promise<DsaProblem> {
    const row = await db.dsaProblem.findUnique({ where: { id }, include: PROBLEM_DETAIL_INCLUDE });
    if (row === null) throw dsaError.problemNotFound();
    return toProblemResponse(row);
  }

  /** 404 when any of the ids is not a pattern (a deleted pattern included). */
  private async assertPatternsExist(tx: Tx, patternIds: string[]): Promise<void> {
    const found = await tx.dsaPattern.count({ where: { id: { in: patternIds } } });
    if (found !== patternIds.length) throw dsaError.patternNotFound();
  }

  /**
   * Links a problem to patterns; each new link goes to the end of its pattern (max + 1).
   * Two problems added to one pattern at the same moment may get the same number: harmless,
   * the list then falls back to the title.
   */
  private async addLinks(tx: Tx, problemId: string, patternIds: string[], primaryId: string): Promise<void> {
    if (patternIds.length === 0) return;
    const maxima = await tx.dsaPatternProblem.groupBy({
      by: ['patternId'],
      where: { patternId: { in: patternIds } },
      _max: { sortOrder: true },
    });
    const nextOrder = new Map(maxima.map((row) => [row.patternId, (row._max.sortOrder ?? -1) + 1]));
    await tx.dsaPatternProblem.createMany({
      data: patternIds.map((patternId) => ({
        patternId,
        problemId,
        isPrimary: patternId === primaryId,
        sortOrder: nextOrder.get(patternId) ?? 0,
      })),
    });
  }

  /**
   * PATCH: new patterns and/or a new primary. Kept links keep their sortOrder; removed links
   * go; new links are appended. Does nothing when the request names neither.
   */
  private async changeLinks(tx: Tx, problemId: string, current: Link[], dto: UpdateProblemDto): Promise<void> {
    if (dto.patternIds === undefined && dto.primaryPatternId === undefined) return;

    const patternIds = dto.patternIds ?? current.map((link) => link.patternId);
    const primaryId = dto.primaryPatternId ?? current.find((link) => link.isPrimary)?.patternId;
    // Reached with a primary alone (the schema already checked it against patternIds).
    if (primaryId === undefined || !patternIds.includes(primaryId)) throw dsaError.primaryPatternNotLinked();

    const currentIds = new Set(current.map((link) => link.patternId));
    const added = patternIds.filter((patternId) => !currentIds.has(patternId));
    if (added.length > 0) await this.assertPatternsExist(tx, added);

    // The unique index allows one primary at a time and is checked on every statement, so
    // the old primary is cleared first and the new one set last.
    await tx.dsaPatternProblem.updateMany({
      where: { problemId, isPrimary: true, patternId: { not: primaryId } },
      data: { isPrimary: false },
    });
    await tx.dsaPatternProblem.deleteMany({ where: { problemId, patternId: { notIn: patternIds } } });
    await this.addLinks(tx, problemId, added, primaryId);
    if (currentIds.has(primaryId)) {
      await tx.dsaPatternProblem.updateMany({
        where: { problemId, patternId: primaryId, isPrimary: false },
        data: { isPrimary: true },
      });
    }
  }

  /** Runs a write and turns database conflicts into the contract's errors. */
  private async write<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw translateDsaError(error);
    }
  }
}

function pageInfo(query: ProblemListQuery): { page: number; pageSize: number } {
  return { page: query.page, pageSize: query.pageSize };
}
