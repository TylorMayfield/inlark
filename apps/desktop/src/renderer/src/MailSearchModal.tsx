import { Button, Modal } from '@inlark/ui'
import { Search } from '@inlark/ui/icons'
import { useEffect, useRef, type ReactNode } from 'react'

export function MailSearchModal({
  open,
  onOpenChange,
  value,
  onChange,
  onSubmit,
  placeholder = 'Search mail',
  scope,
  error,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  placeholder?: string
  scope: string
  error?: string
  children?: ReactNode
}) {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => field.current?.select())
    return () => cancelAnimationFrame(frame)
  }, [open])

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Search mail"
      description={scope}
      className="mail-search-modal"
      initialFocus={field}
    >
      <form
        onKeyDown={(event) => {
          if (
            (event.metaKey || event.ctrlKey) &&
            !event.altKey &&
            !event.shiftKey &&
            event.key.toLowerCase() === 'f'
          ) {
            event.preventDefault()
            field.current?.select()
          }
        }}
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <div className="input-group gap-3 rounded-lg px-3.5">
          <Search size={18} aria-hidden />
          <input
            ref={field}
            autoFocus
            type="search"
            aria-label={placeholder}
            aria-invalid={error ? true : undefined}
            placeholder={placeholder}
            value={value}
            maxLength={250}
            onChange={(event) => onChange(event.target.value)}
            className="py-3.5 text-[14px]"
          />
        </div>
        {children}
        {error && (
          <p role="alert" className="mt-3 text-xs text-danger">
            {error}
          </p>
        )}
        <div className="mt-5 flex items-center justify-between gap-3">
          <span className="text-[11px] text-muted">
            <kbd>Esc</kbd> to close
          </span>
          <Button type="submit" variant="primary">
            Search <kbd className="ml-1">↵</kbd>
          </Button>
        </div>
      </form>
    </Modal>
  )
}
