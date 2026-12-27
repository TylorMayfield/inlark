import { friendlyError } from '@inlark/core'
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { buildGmailSearch, emptyGmailFilters, type GmailSearchFilters } from '../../gmail-search'
import { focusSearchField } from '../../SearchBar'
import type { NativeMailProvider } from '../contracts'

const noSearch = { text: '', filters: emptyGmailFilters, query: '' }

export function useMailSearch({
  provider,
  list,
  readerOpen,
  onApply,
}: {
  provider: NativeMailProvider
  list: RefObject<HTMLDivElement | null>
  readerOpen: boolean
  onApply: () => void
}) {
  const field = useRef<HTMLInputElement>(null)
  // The revision gives the search bar a fresh start whenever the applied search changes.
  const [applied, setApplied] = useState({ ...noSearch, revision: 0 })
  const { query } = applied
  const returnTo = useRef<{ id: string; scroll: number } | null>(null)
  useLayoutEffect(() => {
    if (readerOpen || !returnTo.current || !list.current) return
    const { id, scroll } = returnTo.current
    returnTo.current = null
    const row = Array.from(
      list.current.querySelectorAll<HTMLButtonElement>('[data-mail-row]'),
    ).find((button) => button.dataset.mailRow === id)
    row?.focus({ preventScroll: true })
    list.current.scrollTop = scroll
  }, [readerOpen, list])

  function show(next: typeof noSearch) {
    setApplied((current) => ({ ...next, revision: current.revision + 1 }))
  }
  function apply(next: typeof noSearch) {
    returnTo.current = null
    show(next)
    onApply()
    if (list.current) list.current.scrollTop = 0
  }
  const focusList = () => list.current?.focus({ preventScroll: true })
  return {
    field,
    applied,
    query,
    focus: () => focusSearchField(field),
    focusList,
    /** Drops the search without leaving the open message. */
    reset: () => show(noSearch),
    clear: () => apply(noSearch),
    /** Runs a search, or says why it can't. */
    submit: (text: string, filters: GmailSearchFilters): string | void => {
      let built: string
      try {
        built = provider === 'gmail' ? buildGmailSearch(text, filters) : text.trim()
      } catch (cause) {
        return friendlyError(cause, 'Could not run that search.')
      }
      apply({ text: text.trim(), filters, query: built })
      // J and K move through the results straight away.
      requestAnimationFrame(focusList)
    },
    forgetReturn: () => {
      returnTo.current = null
    },
    rememberMessage: (id: string, selected: string) => {
      if (id && query && !selected) returnTo.current = { id, scroll: list.current?.scrollTop ?? 0 }
      else if (id && query && returnTo.current) returnTo.current.id = id
    },
  }
}

export type MailSearch = ReturnType<typeof useMailSearch>
