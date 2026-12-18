import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { AuthCryptoService } from './auth-crypto.service.js';

function make(overrides: Partial<Record<string, string>> = {}) {
  const values: Record<string, string | undefined> = {
    SESSION_SECRET: 's'.repeat(40),
    TOTP_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    ...overrides,
  };
  return new AuthCryptoService({ get: (key: string) => values[key] } as unknown as ConfigService<Env, true>);
}

describe('AuthCryptoService', () => {
  it('refuses to start without its keys', () => {
    expect(() => make({ SESSION_SECRET: undefined })).toThrow(/SESSION_SECRET/);
    expect(() => make({ TOTP_ENCRYPTION_KEY: undefined })).toThrow(/TOTP_ENCRYPTION_KEY/);
  });

  it('encrypts and decrypts, with a different ciphertext every time', () => {
    const crypto = make();
    const a = crypto.encrypt('JBSWY3DPEHPK3PXP', 'user-1');
    const b = crypto.encrypt('JBSWY3DPEHPK3PXP', 'user-1');
    expect(a).not.toBe(b);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(crypto.decrypt(a, 'user-1')).toBe('JBSWY3DPEHPK3PXP');
  });

  it('fails to decrypt for another user, a tampered value or another key', () => {
    const crypto = make();
    const sealed = crypto.encrypt('secret', 'user-1');
    expect(() => crypto.decrypt(sealed, 'user-2')).toThrow();
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => crypto.decrypt(parts.join('.'), 'user-1')).toThrow();
    const other = make({ TOTP_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString('base64') });
    expect(() => other.decrypt(sealed, 'user-1')).toThrow();
  });

  it('derives separate keys per purpose', () => {
    const crypto = make();
    expect(crypto.identifierHash('x')).not.toBe(crypto.recoveryCodeHash('x'));
    expect(crypto.identifierHash('x')).toBe(crypto.identifierHash('x'));
    expect(crypto.csrfTokenFor('session-1')).not.toBe(crypto.csrfTokenFor('session-2'));
  });

  it('compares in constant time and handles different lengths', () => {
    const crypto = make();
    expect(crypto.safeEqual('abc', 'abc')).toBe(true);
    expect(crypto.safeEqual('abc', 'abd')).toBe(false);
    expect(crypto.safeEqual('abc', 'abcd')).toBe(false);
  });
});
