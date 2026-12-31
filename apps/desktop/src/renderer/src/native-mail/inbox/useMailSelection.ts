import { useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { MessageRowSelection } from '../../NativeMessageRow'
import { selectionActions } from '../../native-mail-selection'
import { selectConversation } from '../../selection'
import type { NativeMessage } from '../contracts'

export function useMailSelection({
  scope,
  entries,
  list,
  isPending,
  disconnecting,
  disconnectingNow,
  keyboardDisabled,
}: {
  scope: string
  entries: NativeMessage[]
  list: RefObject<HTMLDivElement | null>
  isPending: (item: NativeMessage) => boolean
  disconnecting: boolean
  disconnectingNow: RefObject<boolean>
  keyboardDisabled: boolean
}) {
  const [selection, setSelection] = useState({ scope: '', ids: new Set<string>() })
  const anchor = useRef<string | undefined>(undefined)
  const epoch = useRef(0)
  const revision = useRef(0)
  const batches = useRef(0)
  const [busy, setBusy] = useState(false)
  const availableEntries = entries.filter((entry) => !isPending(entry))
  const checkedEntries = availableEntries.filter(
    (entry) => selection.scope === scope && selection.ids.has(entry.id),
  )
  const checkedIds = new Set(checkedEntries.map((entry) => entry.id))
  const blocked = () => disconnecting || disconnectingNow.current

  useLayoutEffect(() => {
    epoch.current += 1
    anchor.current = undefined
    setSelection({ scope, ids: new Set() })
  }, [scope])

  function clear() {
    if (blocked()) return
    revision.current += 1
    anchor.current = undefined
    setSelection({ scope, ids: new Set() })
  }
  function toggle(id: string, range: boolean) {
    if (blocked()) return
    const availableIds = new Set(
      entries.filter((entry) => !isPending(entry)).map((entry) => entry.id),
    )
    if (!availableIds.has(id)) return
    const keys = Array.from(list.current?.querySelectorAll<HTMLElement>('[data-mail-row]') ?? [])
      .map((row) => row.dataset.mailRow!)
      .filter((key) => availableIds.has(key))
    const from = range ? anchor.current : undefined
    revision.current += 1
    setSelection((current) => ({
      scope,
      ids: selectConversation(keys, current.scope === scope ? current.ids : new Set(), id, from),
    }))
    if (!range || !anchor.current) anchor.current = id
  }
  function togglePage() {
    if (blocked()) return
    revision.current += 1
    anchor.current = undefined
    setSelection({
      scope,
      ids:
        checkedEntries.length === availableEntries.length
          ? new Set()
          : new Set(availableEntries.map((entry) => entry.id)),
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
      if (!blocked()) {
        revision.current += 1
        anchor.current = undefined
        setSelection({ scope, ids: new Set(availableEntries.map((entry) => entry.id)) })
      }
      return
    }
    if (event.metaKey || event.ctrlKey) return
    if (key === 'escape' && checkedEntries.length > 0) {
      event.preventDefault()
      event.stopPropagation()
      clear()
      return
    }
    const target = event.target instanceof Element ? event.target : null
    const row =
      target?.closest('.native-mail-row')?.querySelector<HTMLElement>('[data-mail-row]') ??
      target?.closest<HTMLElement>('[data-mail-bundle], [data-found-row]')
    if (!row) return
    if (row.dataset.mailRow && (key === 'x' || (key === ' ' && event.target === row))) {
      event.preventDefault()
      event.stopPropagation()
      toggle(row.dataset.mailRow, event.shiftKey)
    } else if (key === 'arrowdown' || key === 'arrowup') {
      const rows = Array.from(
        list.current?.querySelectorAll<HTMLElement>(
          '[data-mail-row], [data-mail-bundle], [data-found-row]',
        ) ?? [],
      )
      const index = rows.indexOf(row)
      const next =
        rows[Math.max(0, Math.min(rows.length - 1, index + (key === 'arrowdown' ? 1 : -1)))]
      if (!next) return
      event.preventDefault()
      event.stopPropagation()
      if (event.shiftKey && row.dataset.mailRow && next.dataset.mailRow) {
        anchor.current ??= row.dataset.mailRow
        toggle(next.dataset.mailRow, true)
      }
      next.focus()
    }
  }

  return {
    busy,
    disabled: disconnecting,
    total: availableEntries.length,
    checkedIds,
    checkedEntries,
    actions: selectionActions(checkedEntries),
    clear,
    togglePage,
    keys,
    isBusy: () => batches.current > 0,
    row: (item: NativeMessage): MessageRowSelection => ({
      checked: checkedIds.has(item.id),
      active: checkedEntries.length > 0,
      busy: disconnecting || isPending(item),
      toggle: (range) => toggle(item.id, range),
      anchor: () => {
        anchor.current = item.id
      },
    }),
    /** Each batch owns a snapshot; background completion cannot replace a newer selection. */
    beginBulk: (items: readonly NativeMessage[] = checkedEntries) => {
      if (blocked()) return undefined
      const targets = items.filter((entry) => !isPending(entry))
      if (!targets.length) return undefined
      const targetIds = new Set(targets.map((entry) => entry.id))
      const startedRevision = ++revision.current
      setSelection((current) => ({
        scope,
        ids: new Set(
          current.scope === scope ? [...current.ids].filter((id) => !targetIds.has(id)) : [],
        ),
      }))
      anchor.current = undefined
      list.current?.focus({ preventScroll: true })
      batches.current += 1
      setBusy(true)
      const started = epoch.current
      const isCurrent = () => epoch.current === started && !disconnectingNow.current
      let released = false
      return {
        targets,
        isCurrent,
        complete: (failed: Set<string>) => {
          if (!isCurrent() || revision.current !== startedRevision || !failed.size) return
          setSelection({ scope, ids: failed })
          anchor.current = undefined
        },
        release: () => {
          if (released) return
          released = true
          batches.current -= 1
          setBusy(batches.current > 0)
        },
      }
    },
  }
}

export type MailSelection = ReturnType<typeof useMailSelection>
