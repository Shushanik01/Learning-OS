import './lib.css'

interface ResultStatusProps {
  isLoading: boolean
  /** Undefined until the first answer arrives. */
  total: number | undefined
  singular: string
  plural: string
}

/** A polite live region, so a screen reader hears "3 notes found" when a filter changes the list. */
export function ResultStatus({ isLoading, total, singular, plural }: ResultStatusProps) {
  const text = isLoading
    ? `Loading ${plural}…`
    : total === undefined
      ? ''
      : total === 0
        ? `No ${plural} found.`
        : `${total} ${total === 1 ? singular : plural} found`
  return (
    <p role="status" className="lib-note">
      {text}
    </p>
  )
}
