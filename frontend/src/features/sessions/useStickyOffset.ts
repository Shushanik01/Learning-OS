import { type RefObject, useEffect } from 'react'

const WIDE_SCREEN = '(min-width: 769px)'
const GAP_PX = 8

/**
 * While the timer bar is stuck to the top of the screen it covers whatever scrolls under it, so a
 * focused control could end up hidden behind it (WCAG 2.4.11). `scroll-padding-top` on the page
 * (see sessions.css) makes the browser keep focused elements below the bar; this hook feeds it the
 * bar's height, and keeps it up to date when the bar grows or wraps. Everything is undone when the
 * bar stops being sticky or goes away.
 */
export function useStickyOffset(ref: RefObject<HTMLElement | null>, sticky: boolean) {
  useEffect(() => {
    const element = ref.current
    if (!element || !sticky) return
    const root = document.documentElement
    // The bar is only sticky on wide screens. (Without matchMedia, as in a test, assume wide.)
    const wide = window.matchMedia?.(WIDE_SCREEN)

    const update = () => {
      const stuck = wide ? wide.matches : true
      const height = Math.ceil(element.getBoundingClientRect().height) + GAP_PX
      root.style.setProperty('--timer-bar-offset', stuck ? `${height}px` : '0px')
    }
    update()

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(element)
    wide?.addEventListener('change', update)
    return () => {
      observer?.disconnect()
      wide?.removeEventListener('change', update)
      root.style.removeProperty('--timer-bar-offset')
    }
  }, [ref, sticky])
}
