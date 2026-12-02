import { invoke } from '@tauri-apps/api/core'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { prepareNativeMailHtml } from './native-mail-html'

export function NativeMailBody({ html, text }: { html?: string | null; text: string }) {
  const [plain, setPlain] = useState(false)
  const [frameError, setFrameError] = useState(false)
  const [linkError, setLinkError] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const body = useMemo(() => {
    if (!html) return null
    try {
      return prepareNativeMailHtml(html, matchMedia('(prefers-color-scheme: dark)').matches)
    } catch {
      // A malformed or unsupported message should never take down the reading pane.
      return null
    }
  }, [html])

  useLayoutEffect(() => {
    if (!body || plain || frameError) return
    const element = frame.current
    const doc = element?.contentDocument
    if (!element || !doc) {
      setFrameError(true)
      return
    }
    let observer: ResizeObserver | undefined
    const resize = () => {
      element.style.height = Math.min(20000, Math.max(72, doc.body?.scrollHeight + 2 || 72)) + 'px'
    }
    const click = (event: MouseEvent) => {
      const target = event.target as Element | null
      const link = target?.closest?.('a[data-mail-link]')
      if (!link) return
      event.preventDefault()
      if (!event.isTrusted || event.type === 'auxclick') return
      const index = Number(link.getAttribute('data-mail-link'))
      const href = body.links[index]
      if (!href) return
      setLinkError(false)
      void invoke('open_mail_link', { url: href }).catch(() => setLinkError(true))
    }
    const blockContextMenu = (event: MouseEvent) => {
      if ((event.target as Element | null)?.closest?.('a')) event.preventDefault()
    }
    try {
      // The frame has no script, popup, form or top-navigation permissions. Same-origin is
      // for this trusted parent to size the inert document and route explicit link clicks.
      doc.open()
      doc.write(body.source)
      doc.close()
      doc.addEventListener('click', click, true)
      doc.addEventListener('auxclick', click, true)
      doc.addEventListener('contextmenu', blockContextMenu, true)
      resize()
      if (typeof ResizeObserver !== 'undefined' && doc.body) {
        observer = new ResizeObserver(resize)
        observer.observe(doc.body)
        observer.observe(element)
      }
    } catch {
      setFrameError(true)
    }
    return () => {
      observer?.disconnect()
      doc.removeEventListener('click', click, true)
      doc.removeEventListener('auxclick', click, true)
      doc.removeEventListener('contextmenu', blockContextMenu, true)
    }
  }, [body, frameError, plain])

  if (!body)
    return <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</div>
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        {!frameError && (
          <button
            type="button"
            className="rounded px-1.5 py-1 text-muted hover:bg-hover hover:text-foreground focus-visible:outline-2"
            onClick={() => {
              setPlain((value) => !value)
              setLinkError(false)
            }}
          >
            {plain ? 'View original formatting' : 'View plain text'}
          </button>
        )}
        {!plain && !frameError && body.remoteImages && <span>Remote images blocked</span>}
        {frameError && <span role="status">Formatting unavailable. Showing plain text.</span>}
        {linkError && <span role="status">Could not open this link in your browser.</span>}
      </div>
      {plain || frameError ? (
        <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</div>
      ) : (
        <iframe
          ref={frame}
          title="Formatted email"
          sandbox="allow-same-origin"
          referrerPolicy="no-referrer"
          className="block w-full rounded-md border-0"
          style={{ minHeight: 72 }}
        />
      )}
    </div>
  )
}
