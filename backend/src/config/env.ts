import { z } from 'zod';

/** An empty `KEY=` line in .env means "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const secret = z.string().min(32, 'must be at least 32 characters');

/** Standard base64 that decodes to exactly 32 bytes (an AES-256 key). */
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
    JOB_HMAC_SECRET: optional(secret),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;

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

/**
 * Used by ConfigModule.forRoot({ validate }). Fails fast at startup. The error
 * names the variables and the rule they broke, never their values.
 */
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
