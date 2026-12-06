import { useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { MessageRowSelection } from '../../NativeMessageRow'
import { selectionActions } from '../../native-mail-selection'
import { selectConversation } from '../../selection'
import type { NativeMessage } from '../contracts'

export function useMailSelection({
  scope,
  entries,
  list,
  pending,
  disconnecting,
  disconnectingNow,
  keyboardDisabled,
}: {
  scope: string
  entries: NativeMessage[]
  list: RefObject<HTMLDivElement | null>
  pending: boolean
  disconnecting: boolean
  disconnectingNow: RefObject<boolean>
  keyboardDisabled: boolean
}) {
  const [selection, setSelection] = useState({ scope: '', ids: new Set<string>() })
  const anchor = useRef<string | undefined>(undefined)
  const epoch = useRef(0)
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const checkedIds = selection.scope === scope ? selection.ids : new Set<string>()
  const checkedEntries = entries.filter((entry) => checkedIds.has(entry.id))
  const blocked = () => lock.current || pending || disconnectingNow.current

  useLayoutEffect(() => {
    epoch.current += 1
    anchor.current = undefined
    setSelection({ scope, ids: new Set() })
  }, [scope])

  function clear() {
    if (lock.current || pending) return
    anchor.current = undefined
    setSelection({ scope, ids: new Set() })
  }
  function toggle(id: string, range: boolean) {
    if (blocked()) return
    const keys = Array.from(
      list.current?.querySelectorAll<HTMLElement>('[data-mail-row]') ?? [],
    ).map((row) => row.dataset.mailRow!)
    const from = range ? anchor.current : undefined
    setSelection((current) => ({
      scope,
      ids: selectConversation(keys, current.scope === scope ? current.ids : new Set(), id, from),
    }))
    if (!range || !anchor.current) anchor.current = id
  }
  function togglePage() {
    if (blocked()) return
    anchor.current = undefined
    setSelection({
      scope,
      ids:
        checkedEntries.length === entries.length
          ? new Set()
          : new Set(entries.map((entry) => entry.id)),
    })
  }
  function keys(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.altKey || keyboardDisabled || event.repeat) return
    if (
      event.target instanceof Element &&
      event.target.closest('input, textarea, select, [contenteditable], [role="menu"]')
    )
      return
    const key = event.key.toLowerCase()
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && key === 'a') {
      event.preventDefault()
      event.stopPropagation()
      if (!blocked()) setSelection({ scope, ids: new Set(entries.map((entry) => entry.id)) })
      return
    }
    if (event.metaKey || event.ctrlKey) return
    if (key === 'escape' && checkedEntries.length > 0) {
      event.preventDefault()
      event.stopPropagation()
      clear()
      return
    }
    const target = event.target instanceof Element ? event.target.closest('.native-mail-row') : null
    const row = target?.querySelector<HTMLElement>('[data-mail-row]')
    if (!row?.dataset.mailRow) return
    if (key === 'x' || (key === ' ' && event.target === row)) {
      event.preventDefault()
      event.stopPropagation()
      toggle(row.dataset.mailRow, event.shiftKey)
    } else if (key === 'arrowdown' || key === 'arrowup') {
      const rows = Array.from(list.current?.querySelectorAll<HTMLElement>('[data-mail-row]') ?? [])
      const index = rows.indexOf(row)
      const next =
        rows[Math.max(0, Math.min(rows.length - 1, index + (key === 'arrowdown' ? 1 : -1)))]
      if (!next?.dataset.mailRow) return
      event.preventDefault()
      event.stopPropagation()
      if (event.shiftKey) {
        anchor.current ??= row.dataset.mailRow
        toggle(next.dataset.mailRow, true)
      }
      next.focus()
    }
  }

  return {
    busy,
    disabled: busy || pending || disconnecting,
    checkedIds,
    checkedEntries,
    actions: selectionActions(checkedEntries),
    clear,
    togglePage,
    keys,
    isBusy: () => lock.current,
    row: (item: NativeMessage): MessageRowSelection => ({
      checked: checkedIds.has(item.id),
      active: checkedEntries.length > 0,
      busy: busy || pending || disconnecting,
      toggle: (range) => toggle(item.id, range),
      anchor: () => {
        anchor.current = item.id
      },
    }),
    /** A completion belongs to the list where the batch began, even after navigation. */
    beginBulk: () => {
      if (blocked() || !checkedEntries.length) return undefined
      lock.current = true
      setBusy(true)
      const started = epoch.current
      const isCurrent = () => epoch.current === started && !disconnectingNow.current
      return {
        targets: [...checkedEntries],
        isCurrent,
        complete: (failed: Set<string>) => {
          if (!isCurrent()) return
          setSelection({ scope, ids: failed })
          anchor.current = undefined
          if (failed.size === 0) list.current?.focus({ preventScroll: true })
        },
        release: () => {
          lock.current = false
          setBusy(false)
        },
      }
    },
  }
}

export type MailSelection = ReturnType<typeof useMailSelection>
