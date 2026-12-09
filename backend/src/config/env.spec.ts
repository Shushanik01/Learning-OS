import { validateEnv } from './env.js';

describe('validateEnv', () => {
  it('applies defaults for optional values', () => {
    const env = validateEnv({ DATABASE_URL: 'postgresql://localhost/db' });

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
  });

  it('coerces PORT from a string', () => {
    const env = validateEnv({
      DATABASE_URL: 'postgresql://localhost/db',
      PORT: '8080',
    });

    expect(env.PORT).toBe(8080);
  });

  it('fails fast when DATABASE_URL is missing', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() =>
      validateEnv({ DATABASE_URL: 'x', NODE_ENV: 'staging' }),
    ).toThrow(/NODE_ENV/);
  });
});
