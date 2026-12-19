import { describe, expect, it } from 'vitest'
import { MAX_URL_LENGTH, safeHref, validateResourceUrl } from './resource-url.ts'

describe('safeHref', () => {
  it('accepts http and https addresses', () => {
    expect(safeHref('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(safeHref('http://example.com')).toBe('http://example.com/')
  })

  it('rejects other protocols, relative paths and plain text', () => {
    for (const value of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'ftp://example.com',
      '/relative/path',
      '//example.com',
      'example.com',
      'https://',
      '',
      null,
      undefined,
    ]) {
      expect(safeHref(value)).toBeNull()
    }
  })
})

describe('validateResourceUrl', () => {
  it('allows an empty URL and a valid one', () => {
    expect(validateResourceUrl('   ')).toBeNull()
    expect(validateResourceUrl(' https://example.com ')).toBeNull()
  })

  it('explains what is wrong', () => {
    expect(validateResourceUrl('javascript:alert(1)')).toMatch(/http/)
    expect(validateResourceUrl(`https://example.com/${'a'.repeat(MAX_URL_LENGTH)}`)).toMatch(/too long/)
  })
})
