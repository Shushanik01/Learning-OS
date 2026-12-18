import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { LOCKOUT_MS, MAX_FAILED_ATTEMPTS } from './auth.constants.js';

export type AttemptResult =
  | { blocked: true; retryAfterSeconds: number }
  | { blocked: false; lockedNow: boolean };

/**
 * 3 consecutive failures -> 3 hours lockout, kept in the database so a restart
 * does not clear it.
 *
 * The attempt is charged BEFORE the credentials are checked and refunded
 * (reset) on success. That order is what makes parallel requests safe: if ten
 * guesses arrive together, the row lock lets them through one by one, and
 * after the third one every other request is already blocked.
 */
@Injectable()
export class LockoutService {
  constructor(private readonly prisma: PrismaService) {}

  async registerAttempt(identifierHash: string): Promise<AttemptResult> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO auth_lockouts (identifier_hash, failed_count, updated_at)
        VALUES (${identifierHash}, 0, now())
        ON CONFLICT (identifier_hash) DO NOTHING`;
      // FOR UPDATE: a second request for the same email waits here until this
      // transaction commits, then sees the updated counter.
      const [row] = await tx.$queryRaw<
        { failed_count: number; locked_until: Date | null }[]
      >`
        SELECT failed_count, locked_until FROM auth_lockouts
        WHERE identifier_hash = ${identifierHash} FOR UPDATE`;
      if (row === undefined) throw new Error('Lockout row missing after insert');

      const now = Date.now();
      const lockedUntil = row.locked_until?.getTime();
      if (lockedUntil !== undefined && lockedUntil > now) {
        return {
          blocked: true,
          retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000),
        } as const;
      }

      // An expired lockout starts a fresh count.
      const previous = lockedUntil === undefined ? row.failed_count : 0;
      const count = previous + 1;
      const lockedNow = count >= MAX_FAILED_ATTEMPTS;
      await tx.authLockout.update({
        where: { identifierHash },
        data: {
          failedCount: count,
          lockedUntil: lockedNow ? new Date(now + LOCKOUT_MS) : null,
        },
      });
      return { blocked: false, lockedNow } as const;
    });
  }

  /** A fully authenticated login resets the counter. */
  async reset(identifierHash: string): Promise<void> {
    await this.prisma.authLockout.deleteMany({ where: { identifierHash } });
  }
}
