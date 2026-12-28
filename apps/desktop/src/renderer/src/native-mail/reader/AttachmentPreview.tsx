import { Dialog } from '@base-ui/react/dialog'
import { Button, IconButton, Notice } from '@inlark/ui'
import { ChevronLeft, ChevronRight, Download, X } from '@inlark/ui/icons'
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { attachmentIcon } from '../../attachment-icon'
import { safeAttachmentName } from '../../mail-actions'
import { prepareNativeMailHtml } from '../../native-mail-html'
import { imageType, previewKind, previewText } from '../attachment-preview'
import type { NativeAttachment } from '../contracts'
import { wordHtml } from '../word-preview'
import { useAttachmentBytes } from './useAttachment'
import './preview.css'

const PdfPreview = lazy(() => import('./PdfPreview'))
type Failed = (reason?: string) => void

function useBlobUrl(bytes: Uint8Array | undefined, type: string) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!bytes) return
    const next = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
    setUrl(next)
    return () => {
      URL.revokeObjectURL(next)
      setUrl(undefined)
    }
  }, [bytes, type])
  return url
}

function ImagePreview({
  bytes,
  name,
  failed,
}: {
  bytes: Uint8Array
  name: string
  failed: Failed
}) {
  const type = useMemo(() => imageType(bytes), [bytes])
  const url = useBlobUrl(type ? bytes : undefined, type ?? '')
  const [actual, setActual] = useState(false)
  useEffect(() => {
    if (!type) failed()
  }, [type])
  if (!url) return null
  return (
    <button
      type="button"
      className={'preview-image' + (actual ? ' preview-image-actual' : '')}
      aria-label={actual ? 'Fit to window' : 'Show actual size'}
      onClick={() => setActual((value) => !value)}
    >
      <img src={url} alt={name} onError={() => failed()} />
    </button>
  )
}

/** Word files keep their text but not their links, which would open inside the preview. */
function withoutLinks(html: string) {
  const inert = document.createElement('template')
  inert.innerHTML = html
  for (const link of inert.content.querySelectorAll('a')) link.replaceWith(...link.childNodes)
  return inert.innerHTML
}

function WordPreview({ bytes, name, failed }: { bytes: Uint8Array; name: string; failed: Failed }) {
  const [source, setSource] = useState<string | null>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    let active = true
    wordHtml(bytes)
      .then((html) => {
        if (!active) return
        // The same cleaning as an email: no scripts and no remote content.
        const safe = prepareNativeMailHtml(withoutLinks(html), false)
        if (safe) setSource(safe.source)
        else failed()
      })
      .catch(() => active && failed())
    return () => {
      active = false
    }
  }, [bytes])
  useEffect(() => {
    const element = frame.current
    if (!element) return
    // The page is as tall as its content, so the window around it does the scrolling.
    const fit = () => {
      const content = element.contentDocument?.body
      if (content) element.style.height = `${Math.ceil(content.offsetHeight)}px`
    }
    const resized = new ResizeObserver(() => requestAnimationFrame(fit))
    resized.observe(element)
    element.addEventListener('load', fit)
    // Keys pressed inside the page would never reach this window, so focus stays outside it.
    const keepFocus = () =>
      setTimeout(() => {
        if (document.activeElement === element)
          element.closest<HTMLElement>('.preview-body')?.focus({ preventScroll: true })
      })
    window.addEventListener('blur', keepFocus)
    return () => {
      resized.disconnect()
      element.removeEventListener('load', fit)
      window.removeEventListener('blur', keepFocus)
    }
  }, [source])
  if (source === null) return <p className="preview-status">Opening…</p>
  return (
    <div className="preview-word">
      <p className="preview-note">Simplified view. The layout may differ from the original.</p>
      {/* Same origin only to measure it. Scripts are never allowed. */}
      <iframe
        ref={frame}
        title={name}
        tabIndex={-1}
        sandbox="allow-same-origin"
        referrerPolicy="no-referrer"
        srcDoc={source}
      />
    </div>
  )
}

function TextPreview({ bytes }: { bytes: Uint8Array }) {
  const { text, shortened } = useMemo(() => previewText(bytes), [bytes])
  return (
    <div className="preview-text">
      {shortened && (
        <p className="preview-note">Only the beginning is shown. Save the file to read it all.</p>
      )}
      <pre>{text || 'This file is empty.'}</pre>
    </div>
  )
}

function PreviewContent({
  file,
  name,
  bytes,
}: {
  file: NativeAttachment
  name: string
  bytes: Uint8Array
}) {
  const [problem, setProblem] = useState<string | null>(null)
  const failed: Failed = (reason) =>
    setProblem(
      reason ?? 'It may be damaged or in a format inlark can’t show. You can still save it.',
    )
  if (problem) return <Notice title="No preview for this file.">{problem}</Notice>
  const kind = previewKind(file)
  if (kind === 'image') return <ImagePreview bytes={bytes} name={name} failed={failed} />
  if (kind === 'word') return <WordPreview bytes={bytes} name={name} failed={failed} />
  if (kind === 'pdf')
    return (
      <Suspense fallback={<p className="preview-status">Opening…</p>}>
        <PdfPreview bytes={bytes} failed={failed} />
      </Suspense>
    )
  return <TextPreview bytes={bytes} />
}

/** Shows a message's files over the app, one at a time, without saving them first. */
export function AttachmentPreview({
  accountId,
  emailId,
  files,
  selected,
  select,
  close,
  opener,
}: {
  accountId: string
  emailId: string
  files: NativeAttachment[]
  selected: string
  select: (id: string) => void
  close: () => void
  /** Gets the keyboard back afterwards. Safari's engine does not focus a pressed button itself. */
  opener: RefObject<HTMLElement | null>
}) {
  const content = useRef<HTMLDivElement>(null)
  const index = Math.max(
    0,
    files.findIndex((file) => file.id === selected),
  )
  const file = files[index]!
  const name = safeAttachmentName(file.filename)
  const Icon = attachmentIcon(file.contentType.toLowerCase(), name)
  const { data: bytes, isError, refetch } = useAttachmentBytes(accountId, emailId, file.id)
  const saveUrl = useBlobUrl(bytes, 'application/octet-stream')
  useLayoutEffect(() => {
    content.current?.scrollTo(0, 0)
  }, [file.id])
  const step = (by: 1 | -1) => {
    const next = files[index + by]
    if (next) select(next.id)
  }
  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="preview-backdrop" />
        <Dialog.Popup
          initialFocus={content}
          finalFocus={opener}
          className="preview-popup"
          // React passes events up to the open message, whose menu is not for this window.
          onContextMenu={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
            if (event.key === 'ArrowLeft') step(-1)
            else if (event.key === 'ArrowRight') step(1)
            else return
            event.preventDefault()
          }}
        >
          <header className="preview-header">
            <Icon size={16} className="shrink-0 text-muted" aria-hidden />
            <Dialog.Title className="preview-title" title={name}>
              {name}
            </Dialog.Title>
            {files.length > 1 && (
              <div className="preview-steps">
                <IconButton
                  label="Previous file"
                  shortcut="←"
                  aria-disabled={index === 0}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft size={16} aria-hidden />
                </IconButton>
                <span aria-live="polite">
                  {index + 1} of {files.length}
                </span>
                <IconButton
                  label="Next file"
                  shortcut="→"
                  aria-disabled={index === files.length - 1}
                  onClick={() => step(1)}
                >
                  <ChevronRight size={16} aria-hidden />
                </IconButton>
              </div>
            )}
            <a
              className="preview-save"
              href={saveUrl}
              download={name}
              aria-disabled={!saveUrl}
              aria-label={`Save ${name}`}
            >
              <Download size={14} aria-hidden /> Save
            </a>
            <Dialog.Close
              render={<Button variant="ghost" size="icon" aria-label="Close preview" />}
            >
              <X size={16} aria-hidden />
            </Dialog.Close>
          </header>
          <div
            className="preview-body"
            ref={content}
            tabIndex={0}
            aria-label={`Preview of ${name}`}
            role="region"
          >
            {bytes ? (
              <PreviewContent key={file.id} file={file} name={name} bytes={bytes} />
            ) : isError ? (
              <Notice
                title="This attachment couldn’t be loaded."
                action={{ label: 'Try again', run: () => void refetch() }}
              >
                It may be over the 8 MB limit, or the connection was interrupted.
              </Notice>
            ) : (
              <p className="preview-status" role="status">
                Loading…
              </p>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
