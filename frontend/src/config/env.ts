import { z } from 'zod'

/**
 * Build-time configuration. Only variables prefixed with VITE_ exist in the
 * browser bundle, so nothing secret may be read here.
 */
const envSchema = z.object({
  // A path on the same origin ("/api") or a full URL. Never empty.
  VITE_API_BASE_URL: z
    .string()
    .regex(
      /^(\/[^\s]*|https?:\/\/[^\s]+)$/,
      'must be a path starting with "/" or an http(s) URL',
    )
    .default('/api'),
})

export type Env = z.infer<typeof envSchema>

export function parseEnv(source: Record<string, unknown>): Env {
  // An unset variable arrives as undefined, an empty line as "".
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== ''),
  )
  const result = envSchema.safeParse(cleaned)
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ')
    throw new Error(`Invalid environment configuration: ${problems}`)
  }
  return result.data
}

/** Validated once at startup: a bad value fails the app immediately. */
export const env = parseEnv(import.meta.env)
