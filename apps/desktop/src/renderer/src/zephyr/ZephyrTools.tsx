import { Button, Dropdown, IconButton, MenuCheckboxItem } from '@inlark/ui'
import { ChevronDown, RefreshCw, Search, X } from '@inlark/ui/icons'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { JiraAccount } from '../jira/contracts'
import { updatedLabel } from '../jira/model'
import type { ZephyrProject } from './contracts'
import { canAddProject } from './model'
import { useZephyr } from './runtime'

const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'

/** Single keys for the list and what is open, never while someone types or a menu is open. */
export function useShortcuts(
  active: boolean,
  field: RefObject<HTMLInputElement | null>,
  /** Returns true for a key it used. */
  press: (key: string, event: KeyboardEvent) => boolean,
) {
  const { refreshNow } = useZephyr()
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined)
  useLayoutEffect(() => {
    keys.current = (event) => {
      if (!active || event.defaultPrevented || event.isComposing) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('dialog, [role="dialog"], [role="menu"], [role="listbox"]')) return
      const modified = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      const typing = !!target?.closest('input, textarea, select, [contenteditable]')
      const focusFilter = modified
        ? !event.shiftKey && !event.altKey && (key === 'k' || key === 'f')
        : key === '/' && !typing
      if (focusFilter) {
        event.preventDefault()
        field.current?.focus()
        field.current?.select()
        return
      }
      if (modified || event.altKey || event.shiftKey || typing) return
      if (key === 'r') {
        event.preventDefault()
        if (!event.repeat) refreshNow()
      } else if (press(key, event)) event.preventDefault()
    }
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])
}

/** Uses the button that is on screen, so a key does nothing the person can't also click. */
export function pressAction(root: HTMLElement | null, key: string, event: KeyboardEvent) {
  const action = {
    s: 'result',
    c: 'comment',
    o: 'open',
    e: 'edit',
    l: 'log',
    n: 'new',
  }[key]
  if (!action || event.repeat) return false
  const control = root?.querySelector<HTMLElement>(`[data-zephyr-action="${action}"]`)
  if (!control) return false
  control.focus()
  if (action === 'comment') control.scrollIntoView({ block: 'nearest' })
  else control.click()
  return true
}

export function FilterField({
  field,
  label,
  enter,
  down,
}: {
  field: RefObject<HTMLInputElement | null>
  label: string
  /** Opens the first match. */
  enter: () => void
  /** Moves on to the list. */
  down: () => void
}) {
  const { filter, setFilter } = useZephyr()
  return (
    <div className="jira-search">
      <Search size={14} aria-hidden />
      <input
        ref={field}
        type="text"
        aria-label={label}
        placeholder={label}
        title={shortcut}
        value={filter}
        maxLength={200}
        spellCheck={false}
        onChange={(event) => setFilter(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (filter) setFilter('')
            else event.currentTarget.blur()
          } else if (event.key === 'ArrowDown') {
            event.preventDefault()
            down()
          } else if (event.key === 'Enter') {
            event.preventDefault()
            enter()
          }
        }}
      />
      {filter && (
        <button
          type="button"
          className="jira-clear"
          aria-label="Clear filter"
          onClick={() => {
            setFilter('')
            field.current?.focus()
          }}
        >
          <X size={14} aria-hidden />
        </button>
      )}
    </div>
  )
}

export function Refresh({ updatedAt, fetching }: { updatedAt: number; fetching: boolean }) {
  const { refreshNow } = useZephyr()
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((count) => count + 1), 20_000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="jira-refresh">
      {updatedAt > 0 && (
        <span className="zephyr-updated" title="Refreshes every 10 minutes while open">
          {updatedLabel(updatedAt, Date.now())}
        </span>
      )}
      <IconButton
        label={fetching ? 'Refreshing…' : 'Refresh (R)'}
        disabled={fetching}
        onClick={refreshNow}
      >
        <RefreshCw
          size={15}
          className={fetching ? 'motion-safe:animate-spin' : undefined}
          aria-hidden
        />
      </IconButton>
    </div>
  )
}

export function ProjectPicker({
  account,
  projects,
  chosen,
  large,
}: {
  account: JiraAccount
  projects: ZephyrProject[]
  chosen: string[]
  /** Nothing is chosen yet, so this is the next thing to do. */
  large: boolean
}) {
  const { chooseProjects } = useZephyr()
  return (
    <Dropdown
      className="max-h-80"
      trigger={
        <Button variant={large ? 'primary' : 'default'} className="zephyr-projects">
          <span className="truncate">
            {!chosen.length
              ? 'Choose projects'
              : chosen.length < 3
                ? chosen.join(', ')
                : `${chosen.length} projects`}
          </span>
          <ChevronDown size={12} aria-hidden />
        </Button>
      }
    >
      <div className="px-2.5 py-1.75 text-[11px] text-muted">
        {canAddProject(chosen) ? 'Show tests from' : 'Up to 10 projects can be shown'}
      </div>
      {projects.map(({ key, name }) => {
        const on = chosen.includes(key)
        return (
          <MenuCheckboxItem
            key={key}
            checked={on}
            onCheckedChange={() => {
              // The last one stays, because without any there is nothing to show.
              if (on ? chosen.length > 1 : canAddProject(chosen))
                chooseProjects(
                  account,
                  on ? chosen.filter((item) => item !== key) : [...chosen, key],
                )
            }}
          >
            <span className="truncate">
              {name ?? key} {name && <span className="text-faint">{key}</span>}
            </span>
          </MenuCheckboxItem>
        )
      })}
    </Dropdown>
  )
}
