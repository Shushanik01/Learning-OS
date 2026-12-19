const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/

/** Same rule as the server (`^#[0-9A-Fa-f]{6}$`). Anything else is never put into a style attribute. */
export function isHexColor(value: string | null | undefined): value is string {
  return typeof value === 'string' && HEX_COLOR.test(value)
}

/** `<input type="color">` always needs a value, so an unset colour shows neutral grey. */
export const NEUTRAL_COLOR = '#808080'
