import { SlidersHorizontal } from '@inlark/ui/icons'
import { Select } from '@inlark/ui'
import { MailSearchModal } from '../../MailSearchModal'
import type { NativeMailProvider } from '../contracts'
import { button, input } from '../controls'
import type { MailSearch } from './useMailSearch'

export function MailSearchForm({
  search: controller,
  provider,
  allMail,
}: {
  search: MailSearch
  provider: NativeMailProvider
  allMail: boolean
}) {
  const {
    open,
    setOpen,
    input: searchInput,
    setInput: setSearchInput,
    filtersOpen: searchFiltersOpen,
    setFiltersOpen: setSearchFiltersOpen,
    filters: searchFilters,
    setFilters: setSearchFilters,
    error: searchError,
    setError: setSearchError,
    submit: submitSearch,
  } = controller
  return (
    <MailSearchModal
      open={open}
      onOpenChange={setOpen}
      value={searchInput}
      onChange={(value) => {
        setSearchInput(value)
        setSearchError('')
      }}
      onSubmit={submitSearch}
      placeholder={provider === 'gmail' && allMail ? 'Search all mail' : 'Search this folder'}
      scope={
        provider === 'gmail' && allMail
          ? 'Inbox, archive, and sent'
          : 'Searching the current folder'
      }
      error={searchError}
    >
      {provider === 'gmail' && (
        <button
          className={button + ' mt-3 flex items-center gap-1.5 text-xs text-muted'}
          aria-expanded={searchFiltersOpen}
          aria-controls="gmail-search-filters"
          type="button"
          onClick={() => setSearchFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal size={14} aria-hidden /> Filters
        </button>
      )}
      {provider === 'gmail' && searchFiltersOpen && (
        <fieldset
          id="gmail-search-filters"
          className="mt-3 flex w-full flex-wrap items-end gap-2 rounded-md border border-border-strong bg-raised p-2.5"
        >
          <legend className="sr-only">Gmail search filters</legend>
          <label className="grid min-w-36 flex-[2] gap-1 text-xs text-muted">
            From
            <input
              className={input}
              value={searchFilters.sender}
              maxLength={254}
              placeholder="name@example.com"
              onChange={(event) =>
                setSearchFilters((value) => ({
                  ...value,
                  sender: event.target.value,
                }))
              }
            />
          </label>
          <label className="grid min-w-28 flex-1 gap-1 text-xs text-muted">
            <span id="gmail-search-date-label">Date range</span>
            <Select
              aria-labelledby="gmail-search-date-label"
              className={input}
              value={searchFilters.age}
              onValueChange={(age) => setSearchFilters((value) => ({ ...value, age }))}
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
              checked={searchFilters.attachment}
              onChange={(event) =>
                setSearchFilters((value) => ({
                  ...value,
                  attachment: event.target.checked,
                }))
              }
            />
            Has attachments
          </label>
        </fieldset>
      )}
    </MailSearchModal>
  )
}
