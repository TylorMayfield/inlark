import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { buildGmailSearch, emptyGmailFilters } from '../../gmail-search'
import type { NativeMailProvider } from '../contracts'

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
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [filters, setFilters] = useState(emptyGmailFilters)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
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

  function apply(text: string) {
    returnTo.current = null
    setError('')
    setQuery(text.trim())
    onApply()
    if (list.current) list.current.scrollTop = 0
  }
  function clear() {
    setInput('')
    setFilters(emptyGmailFilters)
    setFiltersOpen(false)
    apply('')
  }
  function submit() {
    try {
      apply(provider === 'gmail' ? buildGmailSearch(input, filters) : input)
      setOpen(false)
    } catch (cause) {
      if (cause instanceof Error) setError(cause.message)
    }
  }
  return {
    open,
    setOpen,
    input,
    setInput,
    filtersOpen,
    setFiltersOpen,
    filters,
    setFilters,
    error,
    setError,
    query,
    setQuery,
    apply,
    clear,
    submit,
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
