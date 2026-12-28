import { useEffect, useRef, useState } from 'react'
import { useSavedPreference } from '../../saved-preference'
import { useMediaQuery } from '../../use-media-query'

/**
 * The sidebar sits beside the mail while there is room for it. Hiding it is remembered, and then,
 * as in a small window, it slides over the mail when asked for.
 */
export function useSidebarDrawer(disabled: boolean) {
  // A small window keeps its width for the mail, whatever was chosen for a large one.
  const roomy = useMediaQuery('(min-width: 1060px)')
  const [kept, setPinned] = useSavedPreference<boolean>(
    'workspace',
    'sidebar-pinned',
    true,
    (value): value is boolean => typeof value === 'boolean',
  )
  const pinned = kept && roomy
  const [requested, setOpen] = useState(false)
  const open = requested && !pinned && !disabled
  const drawer = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = () => setOpen(false)
  /** Closes without choosing anything, so the button that opened it takes focus back. */
  const dismiss = () => {
    close()
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  const toggle = () => {
    if (pinned) setPinned(false)
    else if (open) dismiss()
    else setOpen(true)
  }
  const togglePinned = () => {
    if (roomy) setPinned(!pinned)
    close()
  }
  useEffect(() => {
    if (!open) return
    const target =
      drawer.current?.querySelector<HTMLElement>('aside [aria-current="page"]') ??
      drawer.current?.querySelector<HTMLElement>('button')
    target?.focus({ preventScroll: true })
  }, [open])
  const current = useRef({ disabled, toggle })
  useEffect(() => {
    current.current = { disabled, toggle }
  })
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.key !== '\\' || !(event.metaKey || event.ctrlKey)) return
      if (event.altKey || event.shiftKey || event.repeat || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('dialog, [role="dialog"]')) return
      if (current.current.disabled) return
      event.preventDefault()
      current.current.toggle()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [])
  return { pinned, open, drawer, trigger, close, dismiss, toggle, togglePinned }
}
