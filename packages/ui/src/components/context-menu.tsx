import * as React from 'react'
import { Menu } from '@base-ui/react/menu'
import { cn } from '../lib/utils'
import { menuItemClassName, menuPopupClassName } from '../lib/menu-styles'

export type ContextMenuEntry =
  | {
      label: string
      onSelect: () => void | Promise<unknown>
      icon?: React.ReactNode
      disabled?: boolean
      danger?: boolean
      shortcut?: string
    }
  | { separator: true }

type MenuRequest = {
  x: number
  y: number
  items: readonly ContextMenuEntry[]
  label: string
  origin: HTMLElement | null
}
type ContextMenuController = {
  show: (request: MenuRequest) => void
  close: () => void
}
const Context = React.createContext<ContextMenuController | null>(null)

/** One shared popup, including for events forwarded from sandboxed mail frames. */
export function ContextMenuProvider({ children }: { children: React.ReactNode }) {
  const [menu, setMenu] = React.useState<MenuRequest | null>(null)
  const [open, setOpen] = React.useState(false)
  const [error, setError] = React.useState('')
  const controller = React.useMemo<ContextMenuController>(
    () => ({
      show: (request) => {
        if (!request.items.some((item) => !('separator' in item))) return
        setError('')
        setMenu(request)
        setOpen(true)
      },
      close: () => setOpen(false),
    }),
    [],
  )
  React.useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const onScroll = (event: Event) => {
      if (!(event.target as Element | null)?.closest?.('[data-context-menu-popup]')) close()
    }
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    window.addEventListener('hashchange', close)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('hashchange', close)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [open])
  const anchor = React.useMemo(
    () => ({ getBoundingClientRect: () => DOMRect.fromRect({ x: menu?.x ?? 0, y: menu?.y ?? 0 }) }),
    [menu?.x, menu?.y],
  )
  return (
    <Context.Provider value={controller}>
      {children}
      <Menu.Root open={open} onOpenChange={setOpen} modal={false}>
        <Menu.Portal>
          <Menu.Positioner
            anchor={anchor}
            positionMethod="fixed"
            side="bottom"
            align="start"
            sideOffset={2}
            collisionPadding={8}
            className="z-250"
          >
            <Menu.Popup
              aria-label={menu?.label}
              data-context-menu-popup=""
              finalFocus={() => {
                const active = document.activeElement
                // An action may have opened a dialog or focused a different field.
                if (
                  active &&
                  active !== document.body &&
                  !active.closest('[data-context-menu-popup]')
                )
                  return false
                return menu?.origin?.isConnected ? menu.origin : false
              }}
              onContextMenu={(event) => event.preventDefault()}
              onKeyDown={(event) => event.stopPropagation()}
              className={cn(
                menuPopupClassName,
                'min-w-52 max-w-[calc(100vw-16px)] max-h-[min(480px,calc(100vh-16px))] overflow-y-auto',
              )}
            >
              {menu?.items.map((item, index) =>
                'separator' in item ? (
                  <Menu.Separator key={index} className="my-1 h-px bg-border" />
                ) : (
                  <Menu.Item
                    key={item.label}
                    disabled={item.disabled}
                    className={cn(
                      menuItemClassName,
                      '[&>svg]:shrink-0 [&>svg]:text-muted',
                      item.danger && 'text-danger data-highlighted:text-danger [&>svg]:text-danger',
                    )}
                    onClick={() => {
                      if (item.disabled) return
                      setOpen(false)
                      try {
                        Promise.resolve(item.onSelect()).catch(() =>
                          setError('Could not complete that action. Try again.'),
                        )
                      } catch {
                        setError('Could not complete that action. Try again.')
                      }
                    }}
                  >
                    {item.icon}
                    <span className="flex-1">{item.label}</span>
                    {item.shortcut && (
                      <kbd className="ml-5 text-[10px] text-muted">{item.shortcut}</kbd>
                    )}
                  </Menu.Item>
                ),
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      {error && (
        <div
          role="alert"
          className="fixed bottom-5 left-1/2 z-250 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-border-strong bg-raised px-4 py-3 text-xs shadow-popup"
        >
          {error}
          <button
            type="button"
            className="rounded px-2 py-1 hover:bg-hover"
            onClick={() => setError('')}
          >
            Dismiss
          </button>
        </div>
      )}
    </Context.Provider>
  )
}

export function useContextMenu() {
  return React.useContext(Context)
}

/** Adds no wrapper DOM, so virtual rows, lists and existing layouts stay intact. */
export function useContextMenuTrigger(
  /** Long lists pass a function, so each row builds its menu only when it opens. */
  entries: readonly ContextMenuEntry[] | (() => readonly ContextMenuEntry[]),
  label = 'Actions',
) {
  const controller = useContextMenu()
  function show(event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>) {
    if (!controller || event.defaultPrevented) return
    const target = event.target as HTMLElement
    if (
      target.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), a[href]:not([download])',
      )
    )
      return
    const selection = target.ownerDocument.getSelection()
    if (selection?.toString() && selection.containsNode(target, true)) return
    const items = typeof entries === 'function' ? entries() : entries
    if (!items.length) return
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    const mouse = 'clientX' in event && (event.clientX !== 0 || event.clientY !== 0)
    const focusable = target.closest<HTMLElement>('button, [tabindex]') ?? event.currentTarget
    controller.show({
      x: mouse ? event.clientX : rect.left + Math.min(24, rect.width / 2),
      y: mouse ? event.clientY : rect.top + Math.min(24, rect.height / 2),
      items,
      label,
      origin: focusable,
    })
  }
  return {
    onContextMenu: (event: React.MouseEvent<HTMLElement>) => show(event),
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') show(event)
    },
  }
}

export function ContextMenuTarget({
  children,
  items,
  label,
}: {
  children: React.ReactElement<React.HTMLAttributes<HTMLElement>>
  items: readonly ContextMenuEntry[]
  label?: string
}) {
  const trigger = useContextMenuTrigger(items, label)
  return React.cloneElement(children, {
    onContextMenu: (event) => {
      children.props.onContextMenu?.(event)
      trigger.onContextMenu(event)
    },
    onKeyDown: (event) => {
      children.props.onKeyDown?.(event)
      trigger.onKeyDown(event)
    },
  })
}
