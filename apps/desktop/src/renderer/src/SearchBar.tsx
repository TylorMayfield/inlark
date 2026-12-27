import { cn, Notice } from '@inlark/ui'
import { Search, X } from '@inlark/ui/icons'
import { useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'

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
 * typing never re-renders the list. Give it a new `key` when the applied search changes.
 */
export function SearchBar({
  field,
  value,
  placeholder,
  shortcut,
  disabled,
  active = !!value,
  open = false,
  onSubmit,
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
  /** Returns a message when the search can't be run. */
  onSubmit: (text: string) => string | void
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
  function leave(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
    // Menus opened from the filters render elsewhere and close themselves.
    if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return
    event.preventDefault()
    event.stopPropagation()
    setText(value)
    setError('')
    if (event.target instanceof HTMLElement) event.target.blur()
    onLeave?.()
  }
  return (
    <form
      role="search"
      data-open={open || undefined}
      className={cn(
        'group/search relative w-44 min-w-7.5 shrink-[999] focus-within:w-72 data-open:w-72',
        'motion-safe:transition-[width] motion-safe:duration-120',
        '@max-[420px]:focus-within:absolute @max-[420px]:focus-within:inset-x-4 @max-[420px]:focus-within:z-10 @max-[420px]:focus-within:w-auto',
        '@max-[420px]:data-open:absolute @max-[420px]:data-open:inset-x-4 @max-[420px]:data-open:z-10 @max-[420px]:data-open:w-auto',
      )}
      onKeyDown={leave}
      onSubmit={(event) => {
        event.preventDefault()
        setError(onSubmit(text) || '')
      }}
    >
      <div
        className={cn(
          'input-group min-h-7.5 overflow-hidden px-2',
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
        <Search size={14} className={cn(active && 'text-primary')} aria-hidden />
        <input
          ref={field}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          aria-label={placeholder}
          aria-invalid={error ? true : undefined}
          placeholder="Search"
          value={text}
          maxLength={250}
          disabled={disabled}
          onChange={(event) => {
            setText(event.target.value)
            setError('')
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
      {children}
    </form>
  )
}
