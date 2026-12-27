import { type RefObject, useEffect, useRef } from 'react'

/**
 * Like `useRestoreFocus` of the library, but it only moves the focus when it would otherwise be
 * lost. When a panel closes because the user pressed its own Cancel (or Escape), the focused
 * element is removed and the focus falls to <body>: it goes back to `ref`. When the panel closes
 * because the user moved on to another control (opening a different panel), that control keeps
 * the focus.
 */
export function useRestoreFocusIfLost(open: boolean, ref: RefObject<HTMLElement | null>) {
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) {
      const active = document.activeElement
      if (active === null || active === document.body) ref.current?.focus()
    }
    wasOpen.current = open
  }, [open, ref])
}
