import { cn, Notice } from '@inlark/ui'
import { Search, X } from '@inlark/ui/icons'
import { useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'

export type SearchSuggestion = { id: string; label: string; detail?: string; choose: () => void }

/** Moves to the search field and selects its text. False when no field is on screen. */
export function focusSearchField(field: RefObject<HTMLInputElement | null>): boolean {
  if (!field.current?.getClientRects().length) return false
  field.current.focus()
  field.current.select()
  return true
}

/**
 * The quiet search field in a list's title row. It widens while in use, and where the title row is
 * narrow it rests as an icon and covers the row instead. The row must be positioned. What is typed stays in here until it is submitted, so
 * typing never re-renders the list unless `onType` asks for that. Give it a new `key` when the applied search changes.
 */
export function SearchBar({
  field,
  value,
  placeholder,
  shortcut,
  disabled,
  active = !!value,
  open = false,
  wide = false,
  chip,
  suggest,
  onSubmit,
  onType,
  onClear,
  onLeave,
  actions,
  children,
}: {
  field: RefObject<HTMLInputElement | null>
  /** The search the list is showing. */
  value: string
  placeholder: string
  shortcut?: string
  disabled?: boolean
  /** Whether there is a search to clear, including one without any text. */
  active?: boolean
  /** Keeps the field expanded, such as while its filters are showing. */
  open?: boolean
  /** Fills its row and always shows the field, instead of widening while in use. */
  wide?: boolean
  /** Something the search is limited to, shown before the text. Backspace takes it away. */
  chip?: { label: string; remove: (text: string) => void }
  /** Offered under the field while typing. */
  suggest?: (text: string) => SearchSuggestion[]
  /** Returns a message when the search can't be run. */
  onSubmit: (text: string) => string | void
  /** Follows the text while it is typed, for results that need no Enter. */
  onType?: (text: string) => void
  onClear: () => void
  /** Escape returns to the list without changing the search. */
  onLeave?: () => void
  /** Controls placed inside the field, after the text. */
  actions?: ReactNode
  /** Floats under the field, such as filters. */
  children?: ReactNode
}) {
  const [text, setText] = useState(value)
  const [error, setError] = useState('')
  const listId = useId()
  const [typing, setTyping] = useState(false)
  const [choice, setChoice] = useState(-1)
  const suggestions = typing && !open && !disabled ? (suggest?.(text) ?? []) : []
  const chosen = suggestions[choice]
  function pick(suggestion: SearchSuggestion) {
    setTyping(false)
    setChoice(-1)
    suggestion.choose()
  }
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Backspace' && !text && chip) {
      event.preventDefault()
      chip.remove(text)
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && suggestions.length) {
      event.preventDefault()
      const count = suggestions.length + 1
      // One step past either end is the typed text itself.
      setChoice(
        ((((choice + 1 + (event.key === 'ArrowDown' ? 1 : -1)) % count) + count) % count) - 1,
      )
    } else if (event.key === 'ArrowDown' && onType && text) {
      // The results are already there, so Down goes to them.
      event.preventDefault()
      setTyping(false)
      setError(onSubmit(text) || '')
    } else if (event.key === 'Enter' && chosen) {
      event.preventDefault()
      pick(chosen)
    }
  }
  function leave(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
    // Menus opened from the filters render elsewhere and close themselves.
    if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return
    event.preventDefault()
    event.stopPropagation()
    setText(value)
    setError('')
    setTyping(false)
    if (event.target instanceof HTMLElement) event.target.blur()
    onLeave?.()
  }
  return (
    <form
      role="search"
      data-open={open || undefined}
      className={cn(
        'group/search relative',
        wide
          ? 'min-w-0 flex-1'
          : [
              'w-44 min-w-7.5 shrink-[999] focus-within:w-72 data-open:w-72',
              'motion-safe:transition-[width] motion-safe:duration-120',
              '@max-[420px]:focus-within:absolute @max-[420px]:focus-within:inset-x-4 @max-[420px]:focus-within:z-10 @max-[420px]:focus-within:w-auto',
              '@max-[420px]:data-open:absolute @max-[420px]:data-open:inset-x-4 @max-[420px]:data-open:z-10 @max-[420px]:data-open:w-auto',
            ],
      )}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setTyping(false)
      }}
      onKeyDown={leave}
      onSubmit={(event) => {
        event.preventDefault()
        setTyping(false)
        setError(onSubmit(text) || '')
      }}
    >
      <div
        className={cn(
          'input-group overflow-hidden',
          wide ? 'min-h-8.5 px-2.5' : 'min-h-7.5 px-2',
          !open &&
            'not-focus-within:border-transparent not-focus-within:bg-hover/60 not-focus-within:hover:bg-hover',
          'group-focus-within/search:bg-background group-data-open/search:bg-background',
        )}
        title={shortcut ? `${placeholder} · ${shortcut}` : placeholder}
        // The field keeps focus while its buttons are used, so it doesn't shrink under the pointer.
        onMouseDown={(event) => {
          if (event.target === field.current) return
          event.preventDefault()
          field.current?.focus()
        }}
      >
        <Search size={14} className={cn('shrink-0', active && 'text-primary')} aria-hidden />
        {chip && (
          <span className="flex max-w-[55%] shrink-0 items-center gap-1 rounded bg-raised py-0.5 pr-0.5 pl-1.5 text-[12px] text-strong">
            <span className="truncate">{chip.label}</span>
            <button
              type="button"
              className="rounded p-0.5 text-muted hover:text-strong"
              aria-label={`Search everyone, not only ${chip.label}`}
              onClick={() => chip.remove(text)}
            >
              <X size={11} aria-hidden />
            </button>
          </span>
        )}
        <input
          ref={field}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          aria-label={placeholder}
          aria-invalid={error ? true : undefined}
          placeholder={chip ? 'Search their mail' : wide ? placeholder : 'Search'}
          role={suggest ? 'combobox' : undefined}
          aria-expanded={suggest ? suggestions.length > 0 : undefined}
          aria-controls={suggest ? listId : undefined}
          aria-autocomplete={suggest ? 'list' : undefined}
          aria-activedescendant={chosen ? `${listId}-${choice}` : undefined}
          onFocus={() => setTyping(true)}
          onKeyDown={keys}
          value={text}
          maxLength={250}
          disabled={disabled}
          onChange={(event) => {
            setText(event.target.value)
            setError('')
            setTyping(true)
            setChoice(-1)
            onType?.(event.target.value)
          }}
          className="py-1! [&::-webkit-search-cancel-button]:hidden"
        />
        {(text || active) && (
          <button
            type="button"
            className="shrink-0 rounded p-1 hover:bg-hover hover:text-foreground"
            aria-label="Clear search"
            title="Clear search"
            disabled={disabled}
            onClick={() => {
              setText('')
              setError('')
              if (active) onClear()
              else onType?.('')
              // Clearing can replace this field, so focus whichever one is there afterwards.
              requestAnimationFrame(() => field.current?.focus())
            }}
          >
            <X size={14} aria-hidden />
          </button>
        )}
        {actions}
      </div>
      {error && (
        <Notice className="absolute top-full right-0 z-40 mt-1 w-full min-w-60 border-danger/40 bg-raised shadow-popup">
          {error}
        </Notice>
      )}
      {suggestions.length > 0 && !error && (
        <ul
          id={listId}
          role="listbox"
          aria-label="People"
          className="absolute inset-x-0 top-full z-40 mt-1.5 rounded-lg border border-border-strong bg-raised p-1 shadow-popup"
        >
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === choice}
              className="flex cursor-default items-baseline gap-2 rounded-md px-2 py-1.5 text-[13px] text-foreground hover:bg-hover aria-selected:bg-selected"
              // Keeps focus in the field until something is chosen.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(suggestion)}
            >
              <span className="shrink-0 truncate">{suggestion.label}</span>
              {suggestion.detail && (
                <span className="min-w-0 truncate text-[12px] text-muted">{suggestion.detail}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {children}
    </form>
  )
}
