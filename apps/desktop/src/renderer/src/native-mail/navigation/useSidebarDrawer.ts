import { useEffect, useRef, useState } from 'react'
import { useSavedPreference } from '../../saved-preference'

/**
 * The sidebar stays out of the way until it is asked for, sliding over the mail. Keeping it open
 * puts it beside the mail instead, and is remembered.
 */
export function useSidebarDrawer(disabled: boolean) {
  const [pinned, setPinned] = useSavedPreference<boolean>(
    'workspace',
    'sidebar-pinned',
    false,
    (value): value is boolean => typeof value === 'boolean',
  )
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
    setPinned(!pinned)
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
