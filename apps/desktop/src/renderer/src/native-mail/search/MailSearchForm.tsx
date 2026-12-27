import { SlidersHorizontal } from '@inlark/ui/icons'
import { Button, Select } from '@inlark/ui'
import { useEffect, useState } from 'react'
import { SearchBar } from '../../SearchBar'
import type { NativeMailProvider } from '../contracts'
import { input } from '../controls'
import type { MailSearch } from './useMailSearch'

const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘F' : 'Ctrl F'

/** The search bar above the message list and Home, with Gmail's filters. */
export function MailSearchForm({
  search,
  provider,
  placeholder,
  disabled,
}: {
  search: MailSearch
  provider: NativeMailProvider
  placeholder: string
  disabled?: boolean
}) {
  // A new search, folder or account starts the bar over from what is applied.
  return (
    <MailSearchFields
      key={search.applied.revision}
      search={search}
      provider={provider}
      placeholder={placeholder}
      disabled={disabled}
    />
  )
}

function MailSearchFields({
  search,
  provider,
  placeholder,
  disabled,
}: Parameters<typeof MailSearchForm>[0]) {
  const { applied } = search
  const [filters, setFilters] = useState(applied.filters)
  const filterCount = [filters.sender.trim(), filters.age, filters.attachment].filter(
    Boolean,
  ).length
  const [filtersOpen, setFiltersOpen] = useState(false)
  const { field } = search
  useEffect(() => {
    if (!filtersOpen) return
    const outside = (event: Event) => {
      const target = event.target
      if (!(target instanceof Element) || field.current?.form?.contains(target)) return
      // The date range menu renders outside the form.
      if (target.closest('[role="listbox"], [role="presentation"], [data-base-ui-inert]')) return
      setFiltersOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [filtersOpen, field])
  return (
    <SearchBar
      field={search.field}
      value={applied.text}
      active={!!applied.query}
      open={filtersOpen}
      placeholder={placeholder}
      shortcut={shortcut}
      disabled={disabled}
      onSubmit={(text) => search.submit(text, filters)}
      onClear={search.clear}
      onLeave={() => {
        setFilters(applied.filters)
        setFiltersOpen(false)
        search.focusList()
      }}
      actions={
        provider === 'gmail' && (
          <button
            type="button"
            className={`-mr-1 shrink-0 items-center gap-1 rounded px-1 py-1 text-[11px] hover:bg-hover hover:text-foreground ${filterCount ? 'inline-flex text-primary' : 'hidden group-focus-within/search:inline-flex group-data-open/search:inline-flex'}`}
            aria-expanded={filtersOpen}
            aria-controls="gmail-search-filters"
            aria-label={filterCount ? `Filters, ${filterCount} set` : 'Filters'}
            title="Search filters"
            disabled={disabled}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal size={14} aria-hidden />
            {filterCount > 0 && <span className="tabular-nums">{filterCount}</span>}
          </button>
        )
      }
    >
      {provider === 'gmail' && filtersOpen && (
        <fieldset
          id="gmail-search-filters"
          className="absolute top-full right-0 z-30 mt-1.5 grid w-full gap-3 rounded-md border border-border-strong bg-raised p-3 shadow-popup"
        >
          <legend className="sr-only">Gmail search filters</legend>
          <label className="grid gap-1 text-xs text-muted">
            From
            <input
              className={input}
              value={filters.sender}
              maxLength={254}
              placeholder="name@example.com"
              onChange={(event) =>
                setFilters((value) => ({ ...value, sender: event.target.value }))
              }
            />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            <span id="gmail-search-date-label">Date range</span>
            <Select
              aria-labelledby="gmail-search-date-label"
              className={input}
              value={filters.age}
              onValueChange={(age) => setFilters((value) => ({ ...value, age }))}
              options={[
                { value: '', label: 'Any time' },
                { value: '7d', label: 'Past 7 days' },
                { value: '30d', label: 'Past 30 days' },
                { value: '1y', label: 'Past year' },
              ]}
            />
          </label>
          <label className="flex min-h-8 shrink-0 items-center gap-2 text-xs whitespace-nowrap text-foreground">
            <input
              type="checkbox"
              checked={filters.attachment}
              onChange={(event) =>
                setFilters((value) => ({ ...value, attachment: event.target.checked }))
              }
            />
            Has attachments
          </label>
          <Button type="submit" variant="primary" disabled={disabled}>
            Search
          </Button>
        </fieldset>
      )}
    </SearchBar>
  )
}
