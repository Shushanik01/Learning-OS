import { Injectable, OnModuleInit } from '@nestjs/common';
import argon2 from 'argon2';

/**
 * Argon2id with the OWASP minimum parameters (19 MiB, 2 passes, 1 lane). The
 * parameters are stored inside every hash, so they can be raised later and old
 * hashes still verify.
 */
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

@Injectable()
export class PasswordService implements OnModuleInit {
  /** A real hash of a random value, verified when the email is unknown. */
  private dummyHash = '';

  async onModuleInit(): Promise<void> {
    this.dummyHash = await this.hash(`dummy-${Math.random()}-${Date.now()}`);
  }

  hash(password: string): Promise<string> {
    return argon2.hash(password.normalize('NFKC'), ARGON2_OPTIONS);
  }

  /**
   * Always performs one Argon2 verification, even when there is no user, so
   * the response time does not tell whether the email exists. With no hash it
   * verifies against the dummy hash and always returns false.
   */
  async verify(hash: string | undefined, password: string): Promise<boolean> {
    const candidate = password.normalize('NFKC');
    if (hash === undefined) {
      await argon2.verify(this.dummyHash, candidate).catch(() => false);
      return false;
    }
    try {
      return await argon2.verify(hash, candidate);
    } catch {
      return false;
    }
  }
}
