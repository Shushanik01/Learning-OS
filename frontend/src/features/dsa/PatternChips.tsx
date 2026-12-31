import type { DsaPatternRef } from './dsaApi.ts'
import './dsa.css'

/** The patterns of a problem; the primary one is marked for screen readers too, not only by its look. */
export function PatternChips({ patterns }: { patterns: DsaPatternRef[] }) {
  return (
    <ul className="lib-chips dsa-chips" aria-label="Patterns">
      {patterns.map((pattern) => (
        <li key={pattern.id} className={pattern.isPrimary ? 'lib-chip dsa-chip-primary' : 'lib-chip'}>
          {pattern.name}
          {pattern.isPrimary && <span className="dsa-visually-hidden"> (primary)</span>}
        </li>
      ))}
    </ul>
  )
}
