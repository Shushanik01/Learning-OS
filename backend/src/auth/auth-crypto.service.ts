import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import type { Env } from '../config/env.js';

const VERSION = 'v1';

/**
 * Every cryptographic primitive the auth module needs, in one place:
 * - AES-256-GCM for TOTP secrets (key: TOTP_ENCRYPTION_KEY),
 * - HMAC keys derived from SESSION_SECRET with HKDF, one per purpose, so a
 *   value computed for one purpose can never be used for another.
 */
@Injectable()
export class AuthCryptoService {
  private readonly totpKey: Buffer;
  private readonly identifierKey: Buffer;
  private readonly csrfKey: Buffer;
  private readonly recoveryKey: Buffer;

  constructor(config: ConfigService<Env, true>) {
    const sessionSecret = config.get('SESSION_SECRET', { infer: true });
    const totpKey = config.get('TOTP_ENCRYPTION_KEY', { infer: true });
    if (sessionSecret === undefined || totpKey === undefined) {
      throw new Error(
        'SESSION_SECRET and TOTP_ENCRYPTION_KEY must be set: the authentication module cannot start without them',
      );
    }

    this.totpKey = Buffer.from(totpKey, 'base64');
    const derive = (purpose: string) =>
      Buffer.from(
        hkdfSync('sha256', sessionSecret, 'learning-os/auth/v1', purpose, 32),
      );
    this.identifierKey = derive('identifier-hash');
    this.csrfKey = derive('csrf-token');
    this.recoveryKey = derive('recovery-code');
  }

  /** Random, URL-safe, 256 bits. Used for the session cookie. */
  randomToken(): string {
    return randomBytes(32).toString('base64url');
  }

  /** Session tokens are random, so a fast hash is enough: there is nothing to brute-force. */
  sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  /** Same email -> same hash, but the email cannot be recovered without the key. */
  identifierHash(normalizedEmail: string): string {
    return createHmac('sha256', this.identifierKey)
      .update(normalizedEmail)
      .digest('hex');
  }

  recoveryCodeHash(normalizedCode: string): string {
    return createHmac('sha256', this.recoveryKey)
      .update(normalizedCode)
      .digest('hex');
  }

  /** The CSRF token is derived from the session id, so nothing extra is stored. */
  csrfTokenFor(sessionId: string): string {
    return createHmac('sha256', this.csrfKey)
      .update(sessionId)
      .digest('base64url');
  }

  safeEqual(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
  }

  /**
   * AES-256-GCM. A fresh random 96-bit IV per message; the user id is bound
   * as additional authenticated data, so a ciphertext copied to another
   * user's row fails to decrypt. Format: v1.iv.tag.ciphertext (base64url).
   */
  encrypt(plaintext: string, aad: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.totpKey, iv);
    cipher.setAAD(Buffer.from(aad));
    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv, tag, encrypted]
      .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
      .join('.');
  }

  decrypt(payload: string, aad: string): string {
    const [version, iv, tag, encrypted] = payload.split('.');
    if (
      version !== VERSION ||
      iv === undefined ||
      tag === undefined ||
      encrypted === undefined
    ) {
      throw new Error('Unsupported ciphertext format');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.totpKey,
      Buffer.from(iv, 'base64url'),
    );
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }
}
