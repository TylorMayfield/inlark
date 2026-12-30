import { Dialog } from '@base-ui/react/dialog'
import { Button } from '@inlark/ui'
import { Download, FileImage, X } from '@inlark/ui/icons'
import { useQuery } from '@tanstack/react-query'
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { jiraError, pictureSize } from '../jira/model'
import { safeAttachmentName } from '../mail-actions'
import { imageType } from '../native-mail/attachment-preview'
import '../native-mail/reader/preview.css'
import type { ZephyrPicture } from './contracts'
import { pictureAddress, splitPictures } from './model'
import { useZephyr } from './runtime'

/** Opens the test in Jira, where every picture can be seen. */
const InJira = createContext<() => void>(() => undefined)
export const ZephyrPictures = ({ open, children }: { open: () => void; children: ReactNode }) => (
  <InJira.Provider value={open}>{children}</InJira.Provider>
)

/** Text from Zephyr with its pictures where they belong. */
export function ZephyrText({ text, pictures }: { text: string; pictures?: ZephyrPicture[] }) {
  if (!pictures?.length) return text
  return splitPictures(text, pictures).map((part, index) => (
    <Fragment key={index}>
      {typeof part === 'string' ? part : <Picture key={part.src} picture={part} />}
    </Fragment>
  ))
}

function usePicture(picture: ZephyrPicture, enabled: boolean) {
  const { client, services } = useZephyr()
  const query = useQuery(
    {
      queryKey: ['picture', pictureAddress(picture.src)],
      queryFn: async () => {
        const bytes = await services.picture(picture.src)
        const type = imageType(bytes)
        // A page that asks to sign in is no picture either.
        if (!type) throw { kind: 'other', message: 'Zephyr only shows this picture in Jira.' }
        return new Blob([bytes as BlobPart], { type })
      },
      staleTime: Infinity,
      gcTime: 10 * 60_000,
      // Asking again right away for what isn't allowed only uses up requests.
      retryOnMount: false,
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

function Picture({ picture }: { picture: ZephyrPicture }) {
  const openJira = useContext(InJira)
  const root = useRef<HTMLButtonElement>(null)
  const [near, setNear] = useState(false)
  const [broken, setBroken] = useState(false)
  const [shown, setShown] = useState(false)
  const image = usePicture(picture, near)
  useEffect(() => {
    if (near || !root.current) return
    const observer = new IntersectionObserver(
      (entries) => entries.some((entry) => entry.isIntersecting) && setNear(true),
      { root: root.current.closest('.jira-ticket-body'), rootMargin: '600px 0px' },
    )
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [near])
  if (image.error || broken) {
    const offline = !broken && jiraError(image.error).kind === 'network'
    return (
      <span className="zephyr-picture-problem">
        <button
          type="button"
          className="jira-file"
          title="Open the test in Jira to see this picture"
          onClick={openJira}
        >
          <FileImage size={13} aria-hidden />
          <span className="truncate">{picture.name}</span>
          <span className="shrink-0 text-faint">View in Jira</span>
        </button>
        {offline && (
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
  }
  const size = pictureSize({ width: picture.width, height: picture.height }, undefined)
  return (
    <>
      <button
        ref={root}
        type="button"
        className="jira-picture zephyr-picture"
        data-loading={!image.url || undefined}
        data-unsized={!size || undefined}
        style={size ? { width: size.width, aspectRatio: size.ratio } : undefined}
        aria-label={`View ${picture.name}`}
        aria-busy={!image.url || undefined}
        onClick={() => image.url && setShown(true)}
      >
        {image.url && <img src={image.url} alt={picture.name} onError={() => setBroken(true)} />}
      </button>
      {shown && image.url && (
        <Viewer name={picture.name} url={image.url} close={() => setShown(false)} />
      )}
    </>
  )
}

function Viewer({ name: given, url, close }: { name: string; url: string; close: () => void }) {
  const name = safeAttachmentName(given)
  const content = useRef<HTMLDivElement>(null)
  const [actual, setActual] = useState(false)
  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="preview-backdrop" />
        <Dialog.Popup initialFocus={content} className="preview-popup">
          <header className="preview-header">
            <FileImage size={16} className="shrink-0 text-muted" aria-hidden />
            <Dialog.Title className="preview-title" title={name}>
              {name}
            </Dialog.Title>
            <a className="preview-save" href={url} download={name} aria-label={`Save ${name}`}>
              <Download size={14} aria-hidden /> Save
            </a>
            <Dialog.Close
              render={<Button variant="ghost" size="icon" aria-label="Close picture" />}
            >
              <X size={16} aria-hidden />
            </Dialog.Close>
          </header>
          <div
            className="preview-body"
            ref={content}
            tabIndex={0}
            role="region"
            aria-label={`Picture ${name}`}
          >
            <button
              type="button"
              className={'preview-image' + (actual ? ' preview-image-actual' : '')}
              aria-label={actual ? 'Fit to window' : 'Show actual size'}
              onClick={() => setActual((value) => !value)}
            >
              <img src={url} alt={name} />
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
