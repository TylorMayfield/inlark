import { Dialog } from '@base-ui/react/dialog'
import { Button, IconButton, Notice } from '@inlark/ui'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileImage,
  Paperclip,
  X,
} from '@inlark/ui/icons'
import { useQuery } from '@tanstack/react-query'
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { formatBytes } from '../mail-date'
import { safeAttachmentName } from '../mail-actions'
import { imageType } from '../native-mail/attachment-preview'
import '../native-mail/reader/preview.css'
import type { JiraAttachment } from './contracts'
import { findMedia, jiraError, pictureSize } from './model'
import { useJira } from './runtime'

type Pictures = {
  /** Undefined until the ticket has loaded. */
  attachments?: JiraAttachment[]
  openFile: (file: JiraAttachment) => void
  openTicket: () => void
  show: (id: string, opener: HTMLElement) => void
}
const PicturesContext = createContext<Pictures | null>(null)

/** Lets a ticket's description, comments and attachments share pictures and one viewer. */
export function JiraPictures({
  attachments,
  openFile,
  openTicket,
  children,
}: Omit<Pictures, 'show'> & { children: ReactNode }) {
  const [shown, setShown] = useState('')
  const opener = useRef<HTMLElement | null>(null)
  const images = attachments?.filter((file) => file.image) ?? []
  const current = images.find((file) => file.id === shown)
  return (
    <PicturesContext.Provider
      value={{
        attachments,
        openFile,
        openTicket,
        show: (id, from) => {
          opener.current = from
          setShown(id)
        },
      }}
    >
      {children}
      {current && (
        <Viewer
          file={current}
          images={images}
          select={setShown}
          close={() => setShown('')}
          openFile={openFile}
          opener={opener}
        />
      )}
    </PicturesContext.Provider>
  )
}

function usePictures() {
  const pictures = useContext(PicturesContext)
  if (!pictures) throw new Error('Jira pictures require JiraPictures.')
  return pictures
}

/** An attachment never changes, so it is fetched once and let go a while after the ticket closes. */
function useImage(id: string, thumbnail: boolean, enabled: boolean) {
  const { client, services } = useJira()
  const query = useQuery(
    {
      queryKey: ['image', id, thumbnail],
      queryFn: async () => {
        const bytes = await services.image(id, thumbnail)
        const type = imageType(bytes)
        if (!type) throw { kind: 'other', message: 'inlark can’t show this kind of image.' }
        return new Blob([bytes as BlobPart], { type })
      },
      staleTime: Infinity,
      gcTime: 5 * 60_000,
      enabled,
    },
    client,
  )
  const [url, setUrl] = useState<string>()
  useLayoutEffect(() => {
    if (!query.data) return
    const next = URL.createObjectURL(query.data)
    setUrl(next)
    return () => {
      URL.revokeObjectURL(next)
      setUrl(undefined)
    }
  }, [query.data])
  return { ...query, url }
}

/** True once the element has come close to the visible part of the ticket. */
function useNear(target: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near || !target.current) return
    const observer = new IntersectionObserver(
      (entries) => entries.some((entry) => entry.isIntersecting) && setNear(true),
      { root: target.current.closest('.jira-ticket-body'), rootMargin: '600px 0px' },
    )
    observer.observe(target.current)
    return () => observer.disconnect()
  }, [near, target])
  return near
}

/** A picture or file placed inside a description or comment. */
export function JiraMedia({
  attrs,
  inline,
  width,
}: {
  attrs: Record<string, unknown>
  inline: boolean
  width?: unknown
}) {
  const { client, services } = useJira()
  const { attachments, openTicket } = usePictures()
  const { file: named, lookUp } = useMemo(
    () => findMedia(attrs, attachments ?? []),
    [attrs, attachments],
  )
  const ids = lookUp.map((file) => file.id)
  const media = useQuery(
    {
      queryKey: ['media', ids],
      queryFn: () => services.media(ids),
      staleTime: Infinity,
      enabled: ids.length > 0,
    },
    client,
  )
  const found = media.data?.[String(attrs.id).toLowerCase()]
  const file = named ?? lookUp.find((item) => item.id === found)
  const name = typeof attrs.alt === 'string' && attrs.alt ? attrs.alt : (file?.name ?? '')
  if (file && (inline || !file.image)) return <FileChip file={file} />
  const size = pictureSize(attrs, width)
  if (file) return <Picture key={file.id} file={file} name={name} size={size} />
  const searching = !attachments || (ids.length > 0 && media.isPending)
  if (searching && !inline) return <Frame size={size} />
  return (
    <button
      type="button"
      className="jira-file"
      title="Open the ticket in Jira"
      onClick={openTicket}
    >
      <Paperclip size={13} aria-hidden />
      <span className="truncate">{name || 'Attached file'}</span>
    </button>
  )
}

function Frame({ size }: { size: ReturnType<typeof pictureSize> }) {
  return (
    <span
      className="jira-picture"
      data-loading
      style={size ? { width: size.width, aspectRatio: size.ratio } : undefined}
    />
  )
}

function Picture({
  file,
  name,
  size,
}: {
  file: JiraAttachment
  name: string
  size: ReturnType<typeof pictureSize>
}) {
  const { show } = usePictures()
  const root = useRef<HTMLButtonElement>(null)
  const image = useImage(file.id, false, useNear(root))
  const [broken, setBroken] = useState(false)
  if (image.error || broken)
    return (
      <span className="jira-picture-problem">
        <FileChip file={file} />
        <span>{broken ? 'This image can’t be shown.' : jiraError(image.error).message}</span>
        {!broken && jiraError(image.error).kind !== 'signIn' && (
          <button
            type="button"
            className="jira-text-button"
            disabled={image.isFetching}
            onClick={() => void image.refetch()}
          >
            Try again
          </button>
        )}
      </span>
    )
  return (
    <button
      ref={root}
      type="button"
      className="jira-picture"
      data-loading={!image.url || undefined}
      data-unsized={!size || undefined}
      style={size ? { width: size.width, aspectRatio: size.ratio } : undefined}
      aria-label={`View ${name}`}
      onClick={(event) => show(file.id, event.currentTarget)}
    >
      {image.url && <img src={image.url} alt={name} onError={() => setBroken(true)} />}
    </button>
  )
}

function FileChip({ file }: { file: JiraAttachment }) {
  const { openFile, show } = usePictures()
  const Icon = file.image ? FileImage : Paperclip
  return (
    <button
      type="button"
      className="jira-file"
      title={file.image ? `View ${file.name}` : 'Open in browser'}
      onClick={(event) => (file.image ? show(file.id, event.currentTarget) : openFile(file))}
    >
      <Icon size={13} aria-hidden />
      <span className="truncate">{file.name}</span>
      <span className="text-faint">{formatBytes(file.size)}</span>
    </button>
  )
}

/** Everything attached to the ticket: pictures as thumbnails, other files by name. */
export function JiraAttachments() {
  const { attachments = [] } = usePictures()
  if (!attachments.length) return null
  const images = attachments.filter((file) => file.image)
  const files = attachments.filter((file) => !file.image)
  return (
    <section aria-label="Attachments" className="jira-attachments">
      {images.length > 0 && (
        <ul className="jira-thumbnails">
          {images.map((file) => (
            <li key={file.id}>
              <Thumbnail file={file} />
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="jira-files">
          {files.map((file) => (
            <li key={file.id}>
              <FileChip file={file} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Thumbnail({ file }: { file: JiraAttachment }) {
  const { show } = usePictures()
  const root = useRef<HTMLButtonElement>(null)
  const image = useImage(file.id, true, useNear(root))
  return (
    <button
      ref={root}
      type="button"
      className="jira-thumbnail"
      aria-label={`View ${file.name}`}
      title={`${file.name}, ${formatBytes(file.size)}`}
      onClick={(event) => show(file.id, event.currentTarget)}
    >
      {image.url ? (
        <img src={image.url} alt="" />
      ) : (
        // Jira makes thumbnails later than the file itself, and not for every kind.
        image.error && <FileImage size={18} aria-hidden />
      )}
    </button>
  )
}

/** Shows the ticket's pictures over the app, one at a time. */
function Viewer({
  file,
  images,
  select,
  close,
  openFile,
  opener,
}: {
  file: JiraAttachment
  images: JiraAttachment[]
  select: (id: string) => void
  close: () => void
  openFile: (file: JiraAttachment) => void
  opener: RefObject<HTMLElement | null>
}) {
  const content = useRef<HTMLDivElement>(null)
  const index = images.indexOf(file)
  const name = safeAttachmentName(file.name)
  const image = useImage(file.id, false, true)
  const [actual, setActual] = useState(false)
  const [broken, setBroken] = useState(false)
  useLayoutEffect(() => {
    content.current?.scrollTo(0, 0)
    setActual(false)
    setBroken(false)
  }, [file.id])
  const step = (by: 1 | -1) => {
    const next = images[index + by]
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
          onKeyDown={(event) => {
            if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
            if (event.key === 'ArrowLeft') step(-1)
            else if (event.key === 'ArrowRight') step(1)
            else return
            event.preventDefault()
          }}
        >
          <header className="preview-header">
            <FileImage size={16} className="shrink-0 text-muted" aria-hidden />
            <Dialog.Title className="preview-title" title={name}>
              {name}
            </Dialog.Title>
            {images.length > 1 && (
              <div className="preview-steps">
                <IconButton
                  label="Previous image"
                  shortcut="←"
                  aria-disabled={index === 0}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft size={16} aria-hidden />
                </IconButton>
                <span aria-live="polite">
                  {index + 1} of {images.length}
                </span>
                <IconButton
                  label="Next image"
                  shortcut="→"
                  aria-disabled={index === images.length - 1}
                  onClick={() => step(1)}
                >
                  <ChevronRight size={16} aria-hidden />
                </IconButton>
              </div>
            )}
            <IconButton label="Open in browser" onClick={() => openFile(file)}>
              <ExternalLink size={15} aria-hidden />
            </IconButton>
            <a
              className="preview-save"
              href={image.url}
              download={name}
              aria-disabled={!image.url}
              aria-label={`Save ${name}`}
            >
              <Download size={14} aria-hidden /> Save
            </a>
            <Dialog.Close render={<Button variant="ghost" size="icon" aria-label="Close image" />}>
              <X size={16} aria-hidden />
            </Dialog.Close>
          </header>
          <div
            className="preview-body"
            ref={content}
            tabIndex={0}
            role="region"
            aria-label={`Image ${name}`}
          >
            {image.error || broken ? (
              <Notice
                title="This image couldn’t be shown."
                action={
                  broken ? undefined : { label: 'Try again', run: () => void image.refetch() }
                }
              >
                {broken ? 'You can still open it in your browser.' : jiraError(image.error).message}
              </Notice>
            ) : image.url ? (
              <button
                type="button"
                className={'preview-image' + (actual ? ' preview-image-actual' : '')}
                aria-label={actual ? 'Fit to window' : 'Show actual size'}
                onClick={() => setActual((value) => !value)}
              >
                <img src={image.url} alt={name} onError={() => setBroken(true)} />
              </button>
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
