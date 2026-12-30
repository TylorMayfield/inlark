import { invoke } from '@tauri-apps/api/core'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { picturePlaceholder, prepareNativeMailHtml } from './native-mail-html'
import { useDocumentContextMenu } from './ContextMenus'
import { useResolvedTheme } from './theme'
import { useRemoteImagesAllowed } from './native-mail/settings/remote-images'
import { observeEmailFrameSize } from './email-frame-sizing'
import { mailTextParts } from './mail-links'

/** The pictures that came with an email. Must stay the same value for the same email. */
export type MailPictures = {
  has: (id: string) => boolean
  /** The picture at once if it is already here, or null if it can't be shown. */
  load: (id: string) => string | null | Promise<string | null>
}

export function NativeMailBody({
  html,
  text,
  pictures,
}: {
  html?: string | null
  /** A function is read only when plain text is shown; it must return a saved value. */
  text: string | (() => string)
  pictures?: MailPictures
}) {
  const [plain, setPlain] = useState(false)
  const [frameError, setFrameError] = useState(false)
  const [linkError, setLinkError] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const theme = useResolvedTheme()
  const allowRemoteImages = useRemoteImagesAllowed()
  const showContextMenu = useDocumentContextMenu()
  const contextMenuHandler = useRef(showContextMenu)
  contextMenuHandler.current = showContextMenu
  const body = useMemo(() => {
    if (!html) return null
    try {
      return prepareNativeMailHtml(html, theme === 'dark', allowRemoteImages, pictures?.has)
    } catch {
      // A malformed or unsupported message should never take down the reading pane.
      return null
    }
  }, [html, theme, allowRemoteImages, pictures])
  const shownText = !body || plain || frameError ? (typeof text === 'function' ? text() : text) : ''
  const textParts = useMemo(() => mailTextParts(shownText), [shownText])
  const openLink = useCallback((event: MouseEvent, url: string) => {
    // Keep the email inert, including untrusted events and right-clicks. Keyboard
    // activation produces a trusted primary click; middle-click uses auxclick.
    event.preventDefault()
    if (
      !event.isTrusted ||
      !(
        (event.type === 'click' && event.button === 0) ||
        (event.type === 'auxclick' && event.button === 1)
      )
    )
      return
    setLinkError(false)
    void invoke('open_mail_link', { url }).catch(() => setLinkError(true))
  }, [])

  useLayoutEffect(() => {
    if (!body || plain || frameError) return
    const element = frame.current
    const doc = element?.contentDocument
    if (!element || !doc) {
      setFrameError(true)
      return
    }
    let stopSizing: (() => void) | undefined
    let closed = false
    const showPictures = () => {
      for (const image of doc.querySelectorAll<HTMLImageElement>('img[data-mail-picture]')) {
        const id = body.pictures[Number(image.dataset.mailPicture)]
        const failed = () => {
          if (!closed)
            image.replaceWith(
              picturePlaceholder(doc, image.alt.trim() || 'This picture couldn’t be shown.'),
            )
        }
        const show = (source: string | null) => {
          if (closed) return
          if (!source) return failed()
          image.addEventListener('error', failed, { once: true })
          image.src = source
        }
        const loaded = id && pictures ? pictures.load(id) : null
        if (loaded instanceof Promise) void loaded.then(show, failed)
        else show(loaded)
      }
    }
    const click = (event: MouseEvent) => {
      const target = event.target as Element | null
      const link = target?.closest?.('a[data-mail-link]')
      if (!link) return
      const index = Number(link.getAttribute('data-mail-link'))
      const href = body.links[index]
      if (!href) return
      openLink(event, href)
    }
    const contextMenu = (event: MouseEvent) => {
      contextMenuHandler.current(event, doc, {
        frame: element,
        link: (target) => {
          const link = target.closest('a[data-mail-link]')
          return link ? body.links[Number(link.getAttribute('data-mail-link'))] : null
        },
      })
    }
    const contextKey = (event: KeyboardEvent) => {
      // Keyboard events inside a message frame do not bubble into the app.
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
        const escape = new KeyboardEvent('keydown', {
          key: event.key,
          code: event.code,
          repeat: event.repeat,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          bubbles: true,
          cancelable: true,
        })
        element.dispatchEvent(escape)
        if (escape.defaultPrevented) event.preventDefault()
        return
      }
      if (!((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu')) return
      const menuEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      ;(doc.activeElement ?? doc.body).dispatchEvent(menuEvent)
      if (menuEvent.defaultPrevented) event.preventDefault()
    }
    try {
      // Sender scripts are blocked by sanitization and the frame's script-src 'none' CSP.
      // WebKit also needs sandbox script permission for these trusted parent callbacks.
      doc.open()
      doc.write(body.source)
      doc.close()
      showPictures()
      doc.addEventListener('click', click, true)
      doc.addEventListener('auxclick', click, true)
      doc.addEventListener('contextmenu', contextMenu)
      doc.addEventListener('keydown', contextKey)
      stopSizing = observeEmailFrameSize(element, doc, 72, 20000)
    } catch {
      setFrameError(true)
    }
    return () => {
      closed = true
      stopSizing?.()
      doc.removeEventListener('click', click, true)
      doc.removeEventListener('auxclick', click, true)
      doc.removeEventListener('contextmenu', contextMenu)
      doc.removeEventListener('keydown', contextKey)
    }
  }, [body, frameError, plain, openLink, pictures])

  return (
    <div className="min-w-0">
      {(body || linkError) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted">
          {!plain && !frameError && body?.remoteImages && !allowRemoteImages && (
            <span>Remote images blocked</span>
          )}
          {body && !frameError && (
            <button
              type="button"
              className="ml-auto rounded px-1.5 py-1 text-muted hover:bg-hover hover:text-foreground focus-visible:outline-2"
              onClick={() => {
                setPlain((value) => !value)
                setLinkError(false)
              }}
            >
              {plain ? 'View original formatting' : 'View plain text'}
            </button>
          )}
          {frameError && <span role="status">Formatting unavailable. Showing plain text.</span>}
          {linkError && <span role="status">Could not open this link in your browser.</span>}
        </div>
      )}
      {!body || plain || frameError ? (
        <div className="mail-plain-text whitespace-pre-wrap break-words text-sm leading-relaxed">
          {textParts.map((part, index) =>
            part.url ? (
              <a
                key={index}
                href={part.url}
                rel="noreferrer noopener"
                className="underline underline-offset-2 hover:text-accent focus-visible:outline-2"
                onClick={(event) => openLink(event.nativeEvent, part.url!)}
                onAuxClick={(event) => openLink(event.nativeEvent, part.url!)}
              >
                {part.text}
              </a>
            ) : (
              part.text
            ),
          )}
        </div>
      ) : (
        // Changing image permission needs a fresh document: doc.open() can retain the old CSP.
        <iframe
          key={allowRemoteImages ? 'remote-images' : 'blocked-images'}
          ref={frame}
          title="Formatted email"
          sandbox="allow-same-origin allow-scripts"
          referrerPolicy="no-referrer"
          className="block w-full rounded-md border-0"
          style={{ minHeight: 72 }}
        />
      )}
    </div>
  )
}
