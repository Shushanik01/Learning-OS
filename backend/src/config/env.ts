import { z } from 'zod';

/** An empty `KEY=` line in .env means "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const secret = z.string().min(32, 'must be at least 32 characters');

const aes256Key = z
  .string()
  .refine(
    (value) =>
      /^[A-Za-z0-9+/]+={0,2}$/.test(value) &&
      Buffer.from(value, 'base64').length === 32,
    'must be a base64-encoded 32-byte key',
  );

/** A bare origin such as https://app.example.com (scheme + host, no path). */
const origin = z.string().refine((value) => {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.origin === value
    );
  } catch {
    return false;
  }
}, 'must be an origin like https://app.example.com (no path or trailing slash)');

/** The S3 API endpoint: an http(s) URL with no path, query or fragment. */
const endpoint = z.string().refine((value) => {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === '' &&
      url.username === '' &&
      url.password === '' &&
      !value.endsWith('/')
    );
  } catch {
    return false;
  }
}, 'must be an http(s) URL with no path, e.g. https://<account>.r2.cloudflarestorage.com');

/** S3 bucket naming rules (lowercase letters, digits, dots and hyphens). */
const bucketName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a valid bucket name');

/** These four are set together or not at all: file storage is optional. */
export const STORAGE_KEYS = [
  'STORAGE_ENDPOINT',
  'STORAGE_ACCESS_KEY_ID',
  'STORAGE_SECRET_ACCESS_KEY',
  'STORAGE_FILES_BUCKET',
] as const;

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// or postgresql:// URL'),

    APP_ORIGIN: optional(origin),
    SESSION_SECRET: optional(secret),
    TOTP_ENCRYPTION_KEY: optional(aes256Key),
    ORIGIN_SECRET: optional(secret),
    /** One-time token that allows the first registration. Remove it after setup. */
    SETUP_TOKEN: optional(secret),
    JOB_HMAC_SECRET: optional(secret),

    // File storage: Cloudflare R2 in production, Garage locally
    // (`npm run storage:up`). Without it the file endpoints answer 503.
    STORAGE_ENDPOINT: optional(endpoint),
    /** R2 uses "auto"; the local Garage uses "garage". */
    STORAGE_REGION: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().regex(/^[a-z0-9-]{1,40}$/, 'must be a region name such as auto').default('auto'),
    ),
    STORAGE_ACCESS_KEY_ID: optional(z.string().min(1).max(200)),
    STORAGE_SECRET_ACCESS_KEY: optional(z.string().min(1).max(200)),
    STORAGE_FILES_BUCKET: optional(bucketName),
  })
  .superRefine((env, ctx) => {
    const storageSet = STORAGE_KEYS.filter((key) => env[key] !== undefined);
    if (storageSet.length > 0 && storageSet.length < STORAGE_KEYS.length) {
      for (const key of STORAGE_KEYS) {
        if (env[key] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required when file storage is configured',
          });
        }
      }
    }

    if (env.NODE_ENV !== 'production') return;

    if (env.STORAGE_ENDPOINT !== undefined && !env.STORAGE_ENDPOINT.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_ENDPOINT'],
        message: 'must use https in production',
      });
    }

    const requiredInProduction = [
      'APP_ORIGIN',
      'SESSION_SECRET',
      'TOTP_ENCRYPTION_KEY',
      'ORIGIN_SECRET',
      'JOB_HMAC_SECRET',
    ] as const;
    for (const key of requiredInProduction) {
      if (env[key] === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'is required in production',
        });
      }
    }

    if (env.APP_ORIGIN !== undefined && !env.APP_ORIGIN.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_ORIGIN'],
        message: 'must use https in production',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Error messages name the variable and the rule, never the value. */
export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${problems}`);
  }
  return result.data;
}

export interface StorageConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  filesBucket: string;
}

/** The storage settings, or null when file storage is not configured. */
export function storageConfig(
  env: Pick<Env, (typeof STORAGE_KEYS)[number] | 'STORAGE_REGION'>,
): StorageConfig | null {
  if (
    env.STORAGE_ENDPOINT === undefined ||
    env.STORAGE_ACCESS_KEY_ID === undefined ||
    env.STORAGE_SECRET_ACCESS_KEY === undefined ||
    env.STORAGE_FILES_BUCKET === undefined
  ) {
    return null;
  }
  return {
    endpoint: env.STORAGE_ENDPOINT,
    region: env.STORAGE_REGION,
    accessKeyId: env.STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
    filesBucket: env.STORAGE_FILES_BUCKET,
  };
}
