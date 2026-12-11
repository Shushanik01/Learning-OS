import { describe, expect, it } from 'vitest'
import { parseEnv } from './env'

describe('parseEnv', () => {
  it('defaults the API base URL to /api', () => {
    expect(parseEnv({}).VITE_API_BASE_URL).toBe('/api')
    expect(parseEnv({ VITE_API_BASE_URL: '' }).VITE_API_BASE_URL).toBe('/api')
  })

  it.each(['/api', '/v2/api', 'http://localhost:3000/api', 'https://x.test'])(
    'accepts %s',
    (value) => {
      expect(parseEnv({ VITE_API_BASE_URL: value }).VITE_API_BASE_URL).toBe(value)
    },
  )

  it.each(['api', 'localhost:3000', 'ftp://x.test', '/with space'])(
    'rejects %s',
    (value) => {
      expect(() => parseEnv({ VITE_API_BASE_URL: value })).toThrow(
        /VITE_API_BASE_URL/,
      )
    },
  )

  it('ignores variables it does not know, such as Vite built-ins', () => {
    expect(() => parseEnv({ MODE: 'test', DEV: true })).not.toThrow()
  })
})
