import { friendlyError } from '@inlark/core'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { buildGmailSearch, emptyGmailFilters, type GmailSearchFilters } from '../../gmail-search'
import { focusSearchField } from '../../SearchBar'
import type { NativeMailProvider } from '../contracts'

const noSearch = { text: '', filters: emptyGmailFilters, query: '', live: false }
/** Joins the letters of a fast typist into one search. */
const typingPause = 50
/** One letter begins too many words to say anything, so results wait for the second. */
const firstLetter = /(^|\s)[a-z0-9]$/i

export function useMailSearch({
  provider,
  list,
  readerOpen,
  onApply,
}: {
  provider: NativeMailProvider
  list: RefObject<HTMLDivElement | null>
  readerOpen: boolean
  /** `typing` is false for a search that was asked for, and true for one that follows the keys. */
  onApply: (typing: boolean) => void
}) {
  const field = useRef<HTMLInputElement>(null)
  // The revision gives the search bar a fresh start whenever the applied search changes.
  const [applied, setApplied] = useState({ ...noSearch, revision: 0 })
  const { query } = applied
  const typed = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(typed.current), [])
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

  function apply(next: typeof noSearch, typing = false) {
    clearTimeout(typed.current)
    returnTo.current = null
    // While typing, the field is ahead of what is applied and must be left alone.
    setApplied((current) => ({ ...next, revision: current.revision + (typing ? 0 : 1) }))
    onApply(typing)
    if (list.current) list.current.scrollTop = 0
  }
  const focusList = () => list.current?.focus({ preventScroll: true })
  return {
    field,
    applied,
    query,
    focus: () => focusSearchField(field),
    focusList,
    clear: () => apply(noSearch),
    /** Runs a search, or says why it can't. */
    submit: (text: string, filters: GmailSearchFilters): string | void => {
      let built: string
      try {
        built = provider === 'gmail' ? buildGmailSearch(text, filters) : text.trim()
      } catch (cause) {
        return friendlyError(cause, 'Could not run that search.')
      }
      apply({ text: text.trim(), filters, query: built, live: false })
      // J and K move through the results straight away.
      requestAnimationFrame(focusList)
    },
    /** Shows results for what is typed so far, when `answers` says they can be found here. */
    type: (text: string, filters: GmailSearchFilters, answers: (query: string) => boolean) => {
      clearTimeout(typed.current)
      typed.current = setTimeout(() => {
        const words = text.replace(firstLetter, '').trim()
        let built = ''
        try {
          built = buildGmailSearch(words, filters)
        } catch {
          // Half an address or an unfinished filter. Enter explains what is wrong.
          return
        }
        if (!built) {
          if (query) apply(noSearch, true)
        } else if (answers(built)) {
          apply({ text: words, filters, query: built, live: true }, true)
        }
      }, typingPause)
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
