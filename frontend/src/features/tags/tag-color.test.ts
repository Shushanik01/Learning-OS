import { describe, expect, it } from 'vitest'
import { isHexColor } from './tag-color.ts'

describe('isHexColor', () => {
  it('accepts six-digit HEX colours', () => {
    expect(isHexColor('#a1B2c3')).toBe(true)
  })

  it('rejects everything else', () => {
    for (const value of ['red', '#fff', '#12345g', 'url(x)', '#1234567', '', null, undefined]) {
      expect(isHexColor(value)).toBe(false)
    }
  })
})
