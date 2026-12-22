import { storageConfig, validateEnv } from './env.js';

const DB = 'postgresql://localhost/db';
const SECRET = 'a'.repeat(32);
const KEY = Buffer.alloc(32, 1).toString('base64');

const productionEnv = {
  NODE_ENV: 'production',
  DATABASE_URL: DB,
  APP_ORIGIN: 'https://app.example.com',
  SESSION_SECRET: SECRET,
  TOTP_ENCRYPTION_KEY: KEY,
  ORIGIN_SECRET: SECRET,
  JOB_HMAC_SECRET: SECRET,
};

describe('validateEnv', () => {
  it('applies defaults for optional values', () => {
    const env = validateEnv({ DATABASE_URL: DB });

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
  });

  it('coerces PORT from a string', () => {
    expect(validateEnv({ DATABASE_URL: DB, PORT: '8080' }).PORT).toBe(8080);
  });

  it('fails fast when DATABASE_URL is missing', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
  });

  it('rejects a DATABASE_URL that is not a postgres URL', () => {
    expect(() => validateEnv({ DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() =>
      validateEnv({ DATABASE_URL: DB, NODE_ENV: 'staging' }),
    ).toThrow(/NODE_ENV/);
  });

  describe('outside production', () => {
    it('does not require the secrets, and treats an empty line as unset', () => {
      const env = validateEnv({
        DATABASE_URL: DB,
        SESSION_SECRET: '',
        TOTP_ENCRYPTION_KEY: '',
        APP_ORIGIN: '',
      });

      expect(env.SESSION_SECRET).toBeUndefined();
      expect(env.TOTP_ENCRYPTION_KEY).toBeUndefined();
      expect(env.APP_ORIGIN).toBeUndefined();
    });

    it('still checks a value that is present', () => {
      expect(() =>
        validateEnv({ DATABASE_URL: DB, SESSION_SECRET: 'too-short' }),
      ).toThrow(/SESSION_SECRET: must be at least 32 characters/);
      expect(() =>
        validateEnv({ DATABASE_URL: DB, TOTP_ENCRYPTION_KEY: 'c2hvcnQ=' }),
      ).toThrow(/TOTP_ENCRYPTION_KEY: must be a base64-encoded 32-byte key/);
      expect(() =>
        validateEnv({ DATABASE_URL: DB, APP_ORIGIN: 'http://localhost:5173/' }),
      ).toThrow(/APP_ORIGIN/);
    });

    it('accepts a local http origin', () => {
      const env = validateEnv({
        DATABASE_URL: DB,
        APP_ORIGIN: 'http://localhost:5173',
      });
      expect(env.APP_ORIGIN).toBe('http://localhost:5173');
    });
  });

  describe('in production', () => {
    it('accepts a complete configuration', () => {
      expect(validateEnv(productionEnv).NODE_ENV).toBe('production');
    });

    it.each([
      'APP_ORIGIN',
      'SESSION_SECRET',
      'TOTP_ENCRYPTION_KEY',
      'ORIGIN_SECRET',
      'JOB_HMAC_SECRET',
    ])('requires %s', (key) => {
      const { [key as keyof typeof productionEnv]: _omitted, ...rest } =
        productionEnv;
      expect(() => validateEnv(rest)).toThrow(
        new RegExp(`${key}: is required in production`),
      );
      expect(() => validateEnv({ ...rest, [key]: '' })).toThrow(
        new RegExp(`${key}: is required in production`),
      );
    });

    it('requires an https APP_ORIGIN', () => {
      expect(() =>
        validateEnv({ ...productionEnv, APP_ORIGIN: 'http://app.example.com' }),
      ).toThrow(/APP_ORIGIN: must use https in production/);
    });

    it('reports every problem at once', () => {
      expect(() =>
        validateEnv({ NODE_ENV: 'production', DATABASE_URL: DB }),
      ).toThrow(/APP_ORIGIN.*SESSION_SECRET.*TOTP_ENCRYPTION_KEY/);
    });
  });

  it('never puts a secret value in the error message', () => {
    const leaked = 'hunter2-hunter2-hunter2';
    try {
      validateEnv({ DATABASE_URL: DB, TOTP_ENCRYPTION_KEY: leaked });
      throw new Error('expected validateEnv to throw');
    } catch (error) {
      expect((error as Error).message).toContain('TOTP_ENCRYPTION_KEY');
      expect((error as Error).message).not.toContain(leaked);
    }
  });

  describe('file storage', () => {
    const storage = {
      STORAGE_ENDPOINT: 'http://localhost:3900',
      STORAGE_REGION: 'garage',
      STORAGE_ACCESS_KEY_ID: 'GKexample',
      STORAGE_SECRET_ACCESS_KEY: 'example-secret',
      STORAGE_FILES_BUCKET: 'learning-os-files',
    };

    it('is optional: nothing set means not configured', () => {
      const env = validateEnv({ DATABASE_URL: DB });
      expect(storageConfig(env)).toBeNull();
      expect(env.STORAGE_REGION).toBe('auto');
    });

    it('returns the settings when all four values are set', () => {
      expect(storageConfig(validateEnv({ DATABASE_URL: DB, ...storage }))).toEqual({
        endpoint: 'http://localhost:3900',
        region: 'garage',
        accessKeyId: 'GKexample',
        secretAccessKey: 'example-secret',
        filesBucket: 'learning-os-files',
      });
    });

    it('names every missing value when only some are set', () => {
      expect(() =>
        validateEnv({ DATABASE_URL: DB, STORAGE_ENDPOINT: storage.STORAGE_ENDPOINT }),
      ).toThrow(/STORAGE_ACCESS_KEY_ID.*STORAGE_SECRET_ACCESS_KEY.*STORAGE_FILES_BUCKET/);
    });

    it.each([
      'localhost:3900',
      'ftp://example.com',
      'https://example.com/bucket',
      'https://example.com/',
      'https://user:pass@example.com',
    ])('rejects the endpoint %s', (value) => {
      expect(() =>
        validateEnv({ DATABASE_URL: DB, ...storage, STORAGE_ENDPOINT: value }),
      ).toThrow(/STORAGE_ENDPOINT/);
    });

    it('rejects an invalid bucket name', () => {
      expect(() =>
        validateEnv({ DATABASE_URL: DB, ...storage, STORAGE_FILES_BUCKET: 'Bad_Bucket' }),
      ).toThrow(/STORAGE_FILES_BUCKET/);
    });

    it('requires https in production and never echoes the secret', () => {
      let message = '';
      try {
        validateEnv({ ...productionEnv, ...storage });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/STORAGE_ENDPOINT: must use https in production/);
      expect(message).not.toContain('example-secret');
      expect(() =>
        validateEnv({
          ...productionEnv,
          ...storage,
          STORAGE_ENDPOINT: 'https://acc.r2.cloudflarestorage.com',
          STORAGE_REGION: 'auto',
        }),
      ).not.toThrow();
    });
  });
});
