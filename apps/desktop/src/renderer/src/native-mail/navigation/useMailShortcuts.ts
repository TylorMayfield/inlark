import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

const organizeKeys: Record<string, 'archive' | 'star' | 'read'> = {
  e: 'archive',
  s: 'star',
  u: 'read',
}
const replyKeys: Record<string, 'reply' | 'replyAll'> = { r: 'reply', a: 'replyAll' }

export function useMailShortcuts(options: {
  calendarOpen: boolean
  settingsOpen: boolean
  canSearch: boolean
  canCompose: boolean
  canNavigateList: boolean
  list: RefObject<HTMLDivElement | null>
  openSettings: () => void
  closeSettings: () => void
  search: () => void
  compose: () => void
  closeReader?: () => void
  trash?: (focusedId?: string) => void
  /** Archives, stars or toggles read on the focused row, or the open message without one. */
  organize?: (action: 'archive' | 'star' | 'read', focusedId?: string) => void
  reply?: (mode: 'reply' | 'replyAll', focusedId?: string) => void
  /** Tracks the focused row, the selection or the open message. */
  track?: (focusedId?: string) => void
  /** Opens the newsletters waiting to be read, from the list that offers them. */
  catchUp?: () => void
  codex?: () => void
  undo?: () => void
  /** Moves to the next or previous message while an open one covers the list. */
  step?: (direction: 1 | -1) => void
}) {
  const current = useRef(options)
  useLayoutEffect(() => {
    current.current = options
  })
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      const state = current.current
      if (state.calendarOpen || event.defaultPrevented || event.isComposing) return
      if (
        event.target instanceof Element &&
        event.target.closest('dialog, [role="dialog"], [role="menu"], [role="listbox"]')
      )
        return
      const modified = event.metaKey || event.ctrlKey
      if (!event.repeat) {
        if (state.settingsOpen && event.key === 'Escape') {
          event.preventDefault()
          state.closeSettings()
          return
        }
        if (modified && !event.shiftKey && !event.altKey && event.key === ',') {
          event.preventDefault()
          state.openSettings()
          return
        }
        if (state.settingsOpen) return
        if (
          event.key === 'Escape' &&
          !modified &&
          !event.altKey &&
          !event.shiftKey &&
          state.canNavigateList &&
          state.closeReader
        ) {
          event.preventDefault()
          state.closeReader()
          return
        }
        if (modified && !event.altKey) {
          if (!event.shiftKey && event.key.toLowerCase() === 'j' && state.codex) {
            event.preventDefault()
            state.codex()
            return
          }
          if (!event.shiftKey && ['f', 'k'].includes(event.key.toLowerCase()) && state.canSearch) {
            event.preventDefault()
            state.search()
            return
          }
          if (event.shiftKey && event.key.toLowerCase() === 'n' && state.canCompose) {
            event.preventDefault()
            state.compose()
            return
          }
        }
      }
      if (
        event.key.toLowerCase() === 'z' &&
        !modified &&
        !event.shiftKey &&
        !event.altKey &&
        !event.repeat &&
        state.undo &&
        !(
          event.target instanceof Element &&
          event.target.closest('input, textarea, select, [contenteditable]')
        )
      ) {
        event.preventDefault()
        state.undo()
        return
      }
      if (
        event.key === '/' &&
        !modified &&
        !event.altKey &&
        !event.repeat &&
        !event.defaultPrevented &&
        state.canSearch &&
        !state.settingsOpen &&
        !state.calendarOpen &&
        !(
          event.target instanceof Element &&
          event.target.closest('input, textarea, select, [contenteditable], [role="menu"], dialog')
        )
      ) {
        event.preventDefault()
        state.search()
        return
      }
      if (!state.canNavigateList || modified || event.altKey || event.shiftKey) return
      const key = event.key.toLowerCase()
      if (
        event.target instanceof Element &&
        event.target.closest('input, textarea, select, [contenteditable]')
      )
        return
      const act =
        key === 'delete' || key === 'backspace'
          ? state.trash
          : key in organizeKeys
            ? state.organize?.bind(null, organizeKeys[key])
            : key in replyKeys
              ? state.reply?.bind(null, replyKeys[key])
              : key === 't'
                ? state.track
                : key === 'c'
                  ? state.catchUp
                  : undefined
      if (act) {
        if (event.repeat) return
        const focusedRow = document.activeElement?.closest('.native-mail-row')
        const focusedId =
          focusedRow && state.list.current?.contains(focusedRow)
            ? focusedRow.querySelector<HTMLElement>('[data-mail-row]')?.dataset.mailRow
            : undefined
        event.preventDefault()
        // A note or ticket among the results is no email, and the open one wasn't meant.
        if (document.activeElement?.closest('[data-found-row]')) return
        act(focusedId)
        return
      }
      if (key !== 'j' && key !== 'k') return
      if (state.step) {
        event.preventDefault()
        state.step(key === 'j' ? 1 : -1)
        return
      }
      const rows = Array.from(
        state.list.current?.querySelectorAll<HTMLButtonElement>(
          '[data-mail-row], [data-mail-bundle], [data-found-row]',
        ) ?? [],
      )
      if (!rows.length) return
      const focusedRow = document.activeElement
        ?.closest('.native-mail-row')
        ?.querySelector<HTMLButtonElement>('[data-mail-row]')
      const focused = rows.indexOf(focusedRow ?? (document.activeElement as HTMLButtonElement))
      const target =
        focused < 0
          ? key === 'j'
            ? 0
            : rows.length - 1
          : Math.max(0, Math.min(rows.length - 1, focused + (key === 'j' ? 1 : -1)))
      event.preventDefault()
      rows[target].focus()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [])
}
