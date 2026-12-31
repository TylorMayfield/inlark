import { IconButton } from '@inlark/ui'
import {
  ArrowUpRight,
  ChevronDown,
  FileImage,
  FilePdf,
  Link2,
  Trash2,
  Video,
} from '@inlark/ui/icons'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { NoteMedia } from './extensions'
import { fileHref, fileKind, linkedFile, notesError } from './model'
import { useNotes } from './runtime'
import { useUpload } from './uploads'
import '../native-mail/reader/preview.css'

const PdfPreview = lazy(() => import('../native-mail/reader/PdfPreview'))
const icons = { image: FileImage, video: Video, pdf: FilePdf }

function useFileUrl(file: string | undefined) {
  const { services } = useNotes()
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!file) return
    let active = true
    void services.fileUrl(file).then(
      (found) => active && setUrl(found),
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [file, services])
  return url
}

function Media({ node, editor, getPos, selected, deleteNode }: ReactNodeViewProps) {
  const { services, setMessage, revision } = useNotes()
  const src = String(node.attrs.src ?? '')
  const adding = node.attrs.adding as string | null
  const upload = useUpload(adding)
  const file = linkedFile(src)
  const kind = fileKind(file ?? upload?.name ?? '')
  const name = String(node.attrs.name || upload?.name || file || src || 'File')
  const url = useFileUrl(kind === 'pdf' ? undefined : file)
  const [missing, setMissing] = useState(false)
  // It may have arrived since.
  useEffect(() => setMissing(false), [revision, url])

  const arrived = upload?.file
  useEffect(() => {
    if (!adding || !arrived) return
    // Undo removes the file as one step, so its arrival isn't a step of its own.
    queueMicrotask(() => {
      const at = getPos()
      if (editor.isDestroyed || at === undefined) return
      const now = editor.state.doc.nodeAt(at)
      if (now?.attrs.adding !== adding) return
      editor.view.dispatch(
        editor.state.tr
          .setNodeMarkup(at, undefined, { ...now.attrs, src: fileHref(arrived), adding: null })
          .setMeta('addToHistory', false),
      )
    })
  }, [adding, arrived, editor, getPos])

  const open = () => {
    if (file)
      void services.openFile(file).catch((cause) => setMessage({ text: notesError(cause).message }))
    else if (src)
      void services.openLink(src).catch(() => setMessage({ text: 'Could not open this link.' }))
  }
  const Icon = kind ? icons[kind] : Link2
  const tools = (
    <>
      {!adding && (
        <IconButton label={file ? 'Open in another app' : 'Open link'} onClick={open}>
          <ArrowUpRight size={15} aria-hidden />
        </IconButton>
      )}
      {editor.isEditable && (
        <IconButton
          label={adding && !upload?.problem ? 'Cancel' : 'Remove'}
          onClick={() => {
            upload?.stop()
            deleteNode()
          }}
        >
          <Trash2 size={15} aria-hidden />
        </IconButton>
      )}
    </>
  )
  const card = (detail: string) => (
    <div className="note-file">
      <Icon size={18} strokeWidth={1.6} aria-hidden />
      <div className="min-w-0 flex-1">
        <p>{name}</p>
        <small role={adding ? 'status' : undefined}>{detail}</small>
      </div>
      {tools}
    </div>
  )
  let content
  if (adding || !file)
    content = card(
      upload?.problem ??
        (adding
          ? upload
            ? `Adding… ${Math.round(upload.done * 100)}%`
            : 'This file wasn’t added. Remove it and add it again.'
          : 'On the web, so it isn’t loaded here'),
    )
  else if (kind === 'pdf') content = <Pdf file={file} name={name} tools={tools} />
  else if (missing)
    content = card(
      kind === 'video'
        ? 'This video can’t be played here. Try opening it in another app.'
        : 'This picture can’t be shown. It may not be on this computer yet.',
    )
  else
    content = (
      <div className="note-visual">
        {url &&
          (kind === 'video' ? (
            <video
              // WebKit shows black until it is asked for a moment in the video.
              src={`${url}#t=0.001`}
              controls
              preload="metadata"
              onError={() => setMissing(true)}
            >
              {name}
            </video>
          ) : (
            <img
              src={url}
              alt={name}
              draggable={false}
              onDoubleClick={open}
              onError={() => setMissing(true)}
            />
          ))}
        <div className="note-visual-tools">{tools}</div>
      </div>
    )
  return (
    <NodeViewWrapper
      className="note-media"
      data-selected={selected || undefined}
      data-drag-handle
      contentEditable={false}
    >
      {content}
      {adding && upload && !upload.problem && (
        <i className="note-progress" style={{ transform: `scaleX(${upload.done})` }} />
      )}
    </NodeViewWrapper>
  )
}

/** The pages of a PDF, read once they are about to be on screen. */
function Pdf({ file, name, tools }: { file: string; name: string; tools: React.ReactNode }) {
  const { services, revision } = useNotes()
  const holder = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [shown, setShown] = useState(true)
  const [bytes, setBytes] = useState<Uint8Array>()
  const [problem, setProblem] = useState('')
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => entry!.isIntersecting && setNear(true), {
      // The margin only counts around the element that scrolls.
      root: holder.current!.closest('.note-scroll'),
      rootMargin: '600px 0px',
    })
    observer.observe(holder.current!)
    return () => observer.disconnect()
  }, [])
  const wanted = near && shown && !bytes
  useEffect(() => {
    if (!wanted) return
    let active = true
    services.readFile(file).then(
      (found) => {
        if (!active) return
        setProblem('')
        setBytes(found)
      },
      (cause: unknown) => active && setProblem(notesError(cause).message),
    )
    return () => {
      active = false
    }
  }, [wanted, file, services, revision])
  return (
    <div ref={holder} className="note-pdf" data-shown={shown || undefined}>
      <div className="note-file">
        <FilePdf size={18} strokeWidth={1.6} aria-hidden />
        <p className="min-w-0 flex-1">{name}</p>
        <IconButton
          label={shown ? 'Hide pages' : 'Show pages'}
          aria-expanded={shown}
          onClick={() => setShown(!shown)}
        >
          <ChevronDown size={15} className={shown ? 'rotate-180' : undefined} aria-hidden />
        </IconButton>
        {tools}
      </div>
      {shown && (
        <div className="preview-body" tabIndex={0} role="region" aria-label={name}>
          {problem ? (
            <p className="preview-status" role="alert">
              {problem}
            </p>
          ) : bytes ? (
            <Suspense fallback={<p className="preview-status">Opening…</p>}>
              <PdfPreview
                bytes={bytes}
                failed={(reason) =>
                  setProblem(reason ?? 'This PDF can’t be shown here. Try another app.')
                }
              />
            </Suspense>
          ) : (
            <p className="preview-status">Opening…</p>
          )}
        </div>
      )}
    </div>
  )
}

export const NoteMediaWithView = NoteMedia.extend({
  addNodeView: () =>
    ReactNodeViewRenderer(Media, {
      // Buttons, players and PDF pages handle their own clicks and keys.
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null
        if (/^(drag|drop)/.test(event.type)) return false
        return !!target?.closest?.('button, video, .preview-body')
      },
    }),
})
