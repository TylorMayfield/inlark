import { useLayoutEffect, useRef, type RefObject } from 'react'

export function useMessageFocus(
  list: RefObject<HTMLDivElement | null>,
  accountId: string,
  folderId: string,
  revision: unknown,
) {
  const origin = useRef<{
    accountId: string
    folderId: string
    id: string
    index: number
    element: HTMLElement
    action?: string
  } | null>(null)
  useLayoutEffect(() => {
    if (!origin.current) return
    const previous = origin.current
    origin.current = null
    if (
      previous.accountId !== accountId ||
      previous.folderId !== folderId ||
      !list.current ||
      (document.activeElement !== previous.element && document.activeElement !== document.body)
    )
      return
    const rows = Array.from(list.current.querySelectorAll<HTMLButtonElement>('[data-mail-row]'))
    const surviving = rows.find((button) => button.dataset.mailRow === previous.id)
    const control =
      previous.action &&
      surviving
        ?.closest('li')
        ?.querySelector<HTMLButtonElement>(`[data-mail-action="${previous.action}"]`)
    const target =
      control || surviving || rows[Math.min(previous.index, rows.length - 1)] || list.current
    target.focus({ preventScroll: true })
  }, [list, accountId, folderId, revision])
  return {
    capture(id: string) {
      const rows = Array.from(
        list.current?.querySelectorAll<HTMLButtonElement>('[data-mail-row]') ?? [],
      )
      const index = rows.findIndex((button) => button.dataset.mailRow === id)
      const focused = document.activeElement
      origin.current =
        index >= 0 && focused instanceof HTMLElement && rows[index].closest('li')?.contains(focused)
          ? { accountId, folderId, id, index, element: focused, action: focused.dataset.mailAction }
          : null
    },
  }
}
