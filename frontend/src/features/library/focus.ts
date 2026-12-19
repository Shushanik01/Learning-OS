import { type RefObject, useEffect, useRef } from 'react'

/**
 * Returns focus to `ref` when `open` goes from true to false. Closing a form or a
 * confirmation removes the control that had focus; without this focus falls to <body>
 * and a keyboard user has to start again from the top of the page.
 */
export function useRestoreFocus(open: boolean, ref: RefObject<HTMLElement | null>) {
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) ref.current?.focus()
    wasOpen.current = open
  }, [open, ref])
}

/**
 * After an item is deleted its focused button disappears. Moves focus to the next item's
 * first button, or to `fallback` (e.g. the "New note" button) when it was the last one.
 */
export function focusAfterRemoval(removed: HTMLElement | null, fallback: HTMLElement | null) {
  const next = removed?.nextElementSibling
  const target =
    next instanceof HTMLElement && next.matches('article, li')
      ? next.querySelector<HTMLElement>('button:not(:disabled), a[href]')
      : null
  ;(target ?? fallback)?.focus()
}
