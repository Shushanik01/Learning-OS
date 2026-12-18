import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RECOVERY_CODE_COUNT } from './auth.constants.js';
import { AuthCryptoService } from './auth-crypto.service.js';

/** 32 symbols without 0/O/1/I. 32 divides 256, so mapping a byte is unbiased. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

type Db = PrismaService | Prisma.TransactionClient;

@Injectable()
export class RecoveryCodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: AuthCryptoService,
  ) {}

  /** Uppercase, only letters and digits: "abcd-efgh ..." and "ABCDEFGH..." match. */
  static normalize(code: string): string {
    return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  private generateOne(): string {
    const bytes = randomBytes(16);
    const chars = Array.from(bytes, (byte) => ALPHABET[byte & 31]);
    return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-');
  }

  /**
   * Deletes every previous code and stores 10 new ones (only their hashes).
   * Returns the plain codes: this is the only moment they exist in readable form.
   */
  async replaceAll(userId: string, db: Db = this.prisma): Promise<string[]> {
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
      this.generateOne(),
    );
    await db.totpRecoveryCode.deleteMany({ where: { userId } });
    await db.totpRecoveryCode.createMany({
      data: codes.map((code) => ({
        userId,
        codeHash: this.crypto.recoveryCodeHash(RecoveryCodesService.normalize(code)),
      })),
    });
    return codes;
  }

  /**
   * Marks the code as used. A single UPDATE ... WHERE used_at IS NULL, so two
   * simultaneous requests with the same code cannot both succeed.
   */
  async consume(userId: string, code: string): Promise<boolean> {
    const result = await this.prisma.totpRecoveryCode.updateMany({
      where: {
        userId,
        codeHash: this.crypto.recoveryCodeHash(RecoveryCodesService.normalize(code)),
        usedAt: null,
      },
      data: { usedAt: new Date() },
    });
    return result.count === 1;
  }

  remaining(userId: string): Promise<number> {
    return this.prisma.totpRecoveryCode.count({ where: { userId, usedAt: null } });
  }
}
