import { isHexColor } from './tag-color.ts'
import './tag.css'

interface TagChipProps {
  name: string
  color: string | null
}

/** The colour is a dot next to the name, so the text keeps its normal contrast in light and dark. */
export function TagChip({ name, color }: TagChipProps) {
  return (
    <span className="tag-chip">
      {isHexColor(color) && <span className="tag-swatch" style={{ background: color }} aria-hidden="true" />}
      {name}
    </span>
  )
}
