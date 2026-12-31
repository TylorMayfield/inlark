import type { Editor } from '@tiptap/react'
import {
  Fragment,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import { createPortal } from 'react-dom'

export type SuggestionKeys = { press: (event: KeyboardEvent) => boolean }
export type Suggestion = {
  id: string
  label: string
  detail?: string
  icon: ReactNode
  /** The heading it is under. Items of one group follow each other. */
  group?: string
  run: () => void
}

/** The list under what is being typed. The cursor never leaves the text. */
export function SuggestionMenu({
  editor,
  from,
  label,
  items,
  status,
  wide,
  dismiss,
  ref,
}: {
  editor: Editor
  /** Where the typed text starts. */
  from: number
  label: string
  items: readonly Suggestion[]
  status?: string
  wide?: boolean
  dismiss: () => void
  ref: Ref<SuggestionKeys>
}) {
  // By id, so results that arrive later don't move the choice to something else.
  const [active, setActive] = useState<string | null>(null)
  const popup = useRef<HTMLDivElement>(null)
  const index = Math.max(
    0,
    items.findIndex((item) => item.id === active),
  )
  const shown = items.length > 0 || !!status

  useImperativeHandle(ref, () => ({
    press: (event) => {
      if (!shown || event.isComposing) return false
      if (event.key === 'Escape') {
        dismiss()
        event.stopPropagation()
        return true
      }
      if (!items.length) return false
      if (event.key === 'ArrowDown') setActive(items[(index + 1) % items.length]!.id)
      else if (event.key === 'ArrowUp')
        setActive(items[(index - 1 + items.length) % items.length]!.id)
      else if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab')
        items[index]!.run()
      else return false
      return true
    },
  }))

  // Placed by the text it belongs to, above it when there is no room below.
  useLayoutEffect(() => {
    const element = popup.current
    if (!shown || !element) return
    const place = () => {
      const at = editor.view.coordsAtPos(Math.min(from, editor.state.doc.content.size))
      const { offsetWidth: width, offsetHeight: height } = element
      const above = at.bottom + height + 14 > window.innerHeight && at.top > height + 14
      element.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - width - 8))}px`
      element.style.top = `${above ? at.top - height - 6 : at.bottom + 6}px`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(element)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [shown, from, editor])
  const activeId = items[index]?.id
  useEffect(() => {
    if (index === 0) popup.current?.scrollTo({ top: 0 })
    else popup.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [index, activeId])

  if (!shown) return null
  return createPortal(
    <div
      ref={popup}
      className="note-suggestions"
      data-wide={wide || undefined}
      role="listbox"
      aria-label={label}
      onMouseDown={(event) => event.preventDefault()}
    >
      {items.map((item, at) => (
        <Fragment key={item.id}>
          {item.group && item.group !== items[at - 1]?.group && (
            <div role="presentation" className="note-suggestions-group">
              {item.group}
            </div>
          )}
          <div
            role="option"
            aria-selected={at === index}
            onMouseMove={() => at !== index && setActive(item.id)}
            onClick={item.run}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.detail && <small>{item.detail}</small>}
          </div>
        </Fragment>
      ))}
      {status && <p role="status">{status}</p>}
      <span role="status" className="sr-only">
        {items[index]?.label}
      </span>
    </div>,
    document.body,
  )
}
