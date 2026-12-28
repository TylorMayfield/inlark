import { useLayoutEffect, useState, type RefObject } from 'react'

/** Room for a usable list and a readable email next to each other. */
const sideBySideWidth = 820

/** Whether an element is wide enough to show the list and the open email together. */
export function useSideBySide(element: RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = useState(() => window.innerWidth >= sideBySideWidth)
  useLayoutEffect(() => {
    const target = element.current
    if (!target) return
    const measure = () => {
      // Hidden behind settings or the calendar, it has no width to judge by.
      if (target.clientWidth) setWide(target.clientWidth >= sideBySideWidth)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(target)
    return () => observer.disconnect()
  }, [element])
  return wide
}
