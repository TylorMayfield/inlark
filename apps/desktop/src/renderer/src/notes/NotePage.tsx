import { Dropdown, IconButton, MenuItem, Notice } from '@inlark/ui'
import {
  ArrowLeft,
  Check,
  Copy,
  FolderInput,
  MoreHorizontal,
  Plus,
  Star,
  Trash2,
} from '@inlark/ui/icons'
import Placeholder from '@tiptap/extension-placeholder'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ScreenHeader } from '../ScreenHeader'
import type { NotePage, OpenNote } from './contracts'
import { copyNote } from './copy'
import { EditorSuggestions } from './EditorSuggestions'
import { noteExtensions } from './extensions'
import { IconPicker } from './IconPicker'
import { ItemLinkWithView } from './ItemLinkView'
import { linkedItem } from './links'
import { readMarkdown, writeMarkdown } from './markdown'
import { acceptedFiles, namedFile, notesError, titleOf, untitled, type NoteFileKind } from './model'
import { MoveDialog } from './MoveDialog'
import { NoteMediaWithView } from './NoteMediaView'
import { draggedPage } from './NotesNavigation'
import { PageIcon } from './PageIcon'
import { PageLinkWithView } from './PageLinkView'
import { useNotes } from './runtime'
import { NoteSaver } from './saver'
import { SelectionToolbar } from './SelectionToolbar'
import type { SuggestionKeys } from './SuggestionMenu'
import { atTop, inTable, outsideTable } from './tables'
import { TableTools } from './TableTools'
import { startUpload, uploadOf } from './uploads'

/** Reads a page, then hands it to the editor. */
export function NotePageScreen({ id }: { id: string }) {
  const notes = useNotes()
  const { services, closing, pages } = notes
  const [note, setNote] = useState<OpenNote | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setNote(null)
    setProblem(null)
    void closing.current
      .then(() => services.read(id))
      .then(
        (found) => active && setNote(found),
        (cause: unknown) => active && setProblem(notesError(cause).message),
      )
    return () => {
      active = false
    }
  }, [id, services, closing, attempt])
  if (problem || (pages && note && !pages.some((page) => page.id === id)))
    return (
      <Notice
        layout="page"
        className="min-h-0 flex-1"
        title="This page couldn’t be opened."
        action={{ label: 'Try again', run: () => setAttempt((n) => n + 1) }}
        actions={undefined}
      >
        {problem ?? 'It isn’t in your notes anymore.'}
      </Notice>
    )
  if (!note || note.page.id !== id) return <div className="min-h-0 flex-1" aria-busy="true" />
  return <PageEditor key={id} note={note} />
}

/** The editor's own focus waits a frame, and what is typed meanwhile would go somewhere else. */
function writeAt(editor: Editor, at: 'start' | 'end') {
  editor.commands.focus(at)
  editor.view.focus()
}

const looksWritten = /^(#{1,6} |[-*+] |\d+[.)] |> |```|- \[[ x]\] )/m

function PageEditor({ note }: { note: OpenNote }) {
  const notes = useNotes()
  const latest = useRef(notes)
  latest.current = notes
  const { services, tree, pages, revision } = notes
  const listed = pages?.find((page) => page.id === note.page.id) ?? note.page
  const inTrash = !!listed.deleted
  const [title, setTitle] = useState(note.page.title)
  const [icon, setIcon] = useState(note.page.icon)
  const [problem, setProblem] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)
  const [linking, setLinking] = useState(false)
  const [copied, setCopied] = useState(false)
  const now = useRef({ title, icon })
  const heading = useRef<HTMLTextAreaElement>(null)
  const suggestions = useRef<SuggestionKeys>(null)
  const picker = useRef<HTMLInputElement>(null)
  /** What is on disk, as the editor would write it. */
  const onDisk = useRef<string>(undefined)

  const nameOf = useCallback((id: string) => {
    const page = latest.current.pages?.find((other) => other.id === id)
    return page && titleOf(page)
  }, [])

  const moved = useRef(false)
  const [saver] = useState(
    () =>
      new NoteSaver(note.page.id, note.rev, services.save, {
        saved: (page, copied, { title: savedTitle, icon: savedIcon, body }) => {
          onDisk.current = JSON.stringify([savedTitle, savedIcon, body])
          const { noted, changed, setMessage, open, place } = latest.current
          noted(page)
          changed()
          moved.current ||= copied
          if (!moved.current) return
          setMessage({
            text: 'This page was changed somewhere else while you wrote. Your version is now a page of its own.',
          })
          void latest.current.reload()
          if (saver.waiting) return
          moved.current = false
          if (place.kind === 'page' && place.id === note.page.id)
            open({ kind: 'page', id: page.id }, { replace: true })
        },
        failed: (cause) => setProblem(cause ? notesError(cause).message : null),
      }),
  )

  const write = useCallback(
    (editor: Editor) => writeMarkdown(editor.state.doc, { title: nameOf }),
    [nameOf],
  )
  const change = useCallback(
    (editor: Editor) => {
      const { doc } = editor.state
      const { title: newTitle, icon: newIcon } = now.current
      saver.change(() => {
        const body = writeMarkdown(doc, { title: nameOf })
        if (JSON.stringify([newTitle, newIcon, body]) === onDisk.current) return null
        return { title: newTitle, icon: newIcon, body }
      })
    },
    [nameOf, saver],
  )

  const addFiles = useCallback(
    (editor: Editor, files: readonly File[], at?: number) => {
      const usable = files.map(namedFile).filter((file) => !!file)
      if (usable.length < files.length)
        latest.current.setMessage({ text: 'Pages can hold pictures, videos and PDFs.' })
      if (!usable.length) return
      const content = usable.map((file) => ({
        type: 'noteMedia',
        attrs: {
          name: file.name,
          adding: startUpload(
            file.name,
            (progress, signal) => services.addFile(file, progress, signal),
            (cause) => notesError(cause).message,
          ),
        },
      }))
      const chain = editor.chain().focus()
      const { doc, selection } = editor.state
      const place = outsideTable(doc, at ?? selection.from)
      if (at === undefined && place === selection.from) chain.insertContent(content).run()
      else chain.insertContentAt(place, content).run()
    },
    [services],
  )

  const editor: Editor = useEditor({
    editable: !inTrash,
    content: readMarkdown(note.body),
    extensions: [
      ...noteExtensions({
        media: NoteMediaWithView,
        pageLink: PageLinkWithView,
        itemLink: ItemLinkWithView,
      }),
      Placeholder.configure({
        placeholder: ({ node, editor: at }) =>
          node.type.name === 'heading'
            ? `Heading ${node.attrs.level}`
            : at.isEmpty
              ? 'Start writing, or type / to add something'
              : '',
        includeChildren: true,
      }),
    ],
    editorProps: {
      attributes: { class: 'note-text', 'aria-label': 'Page text', role: 'textbox' },
      handleKeyDown: (view, event) => {
        if (suggestions.current?.press(event)) return true
        const { selection } = view.state
        if (
          event.key === 'ArrowUp' &&
          selection.empty &&
          atTop(selection.$from) &&
          view.endOfTextblock('up')
        ) {
          heading.current?.focus()
          return true
        }
        if ((event.metaKey || event.ctrlKey) && event.key === 'k' && !selection.empty) {
          setLinking(true)
          event.preventDefault()
          return true
        }
        return false
      },
      handleClick: (_view, _at, event) => {
        const link = (event.target as Element).closest?.('a[href]')
        const href = link?.getAttribute('href')
        if (!href || event.button !== 0) return false
        event.preventDefault()
        services
          .openLink(href)
          .catch(() => latest.current.setMessage({ text: 'Could not open this link.' }))
        return true
      },
      handlePaste: (_view, event) => {
        const data = event.clipboardData
        const files = [...(data?.files ?? [])]
        const html = data?.getData('text/html') ?? ''
        // Apps that copy a picture of the text along with the text mean the text.
        if (files.length && !data?.getData('text/plain').trim()) {
          addFiles(editor, files)
          return true
        }
        const text = data?.getData('text/plain') ?? ''
        const ticket = linkedItem(text.trim())
        if (
          ticket?.kind === 'ticket' &&
          editor.state.selection.empty &&
          !editor.isActive('codeBlock')
        ) {
          editor
            .chain()
            .focus()
            .insertContent([
              { type: 'itemLink', attrs: { href: ticket.url, label: ticket.key } },
              { type: 'text', text: ' ' },
            ])
            .run()
          return true
        }
        if (html || !looksWritten.test(text) || editor.isActive('codeBlock') || inTable(editor))
          return false
        editor
          .chain()
          .focus()
          .insertContent(readMarkdown(text).content ?? [])
          .run()
        return true
      },
      handleDrop: (view, event) => {
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        const page = event.dataTransfer?.getData(draggedPage)
        const files = [...(event.dataTransfer?.files ?? [])]
        if (page) {
          editor
            .chain()
            .focus()
            .insertContentAt(at ?? view.state.selection.from, {
              type: 'pageLink',
              attrs: { id: page, label: nameOf(page) ?? '' },
            })
            .run()
          return true
        }
        if (!files.length) return false
        event.preventDefault()
        addFiles(editor, files, at)
        return true
      },
    },
    onUpdate: ({ editor: changedEditor }) => change(changedEditor),
  })

  useEffect(() => {
    onDisk.current ??= JSON.stringify([now.current.title, now.current.icon, write(editor)])
  }, [editor, write])
  useEffect(() => {
    editor.setEditable(!inTrash, false)
  }, [editor, inTrash])

  const copy = async () => {
    const { html, text, files } = copyNote(editor.state.doc, nameOf)
    if (!text) {
      notes.setMessage({
        text: files ? 'Only text can be copied, and this page has none.' : 'This page is empty.',
      })
      return
    }
    try {
      await services.copy(html, text)
      setCopied(true)
      if (files)
        notes.setMessage({ text: 'Copied the text. Pictures, videos and PDFs aren’t included.' })
    } catch {
      notes.setMessage({ text: 'Couldn’t copy this page. Try again.' })
    }
  }
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])

  // Leaving saves what is left, and lets files that are still on their way find the page later.
  const { openPage, closing } = notes
  useEffect(() => {
    const flush = () => saver.flush()
    openPage.current = flush
    return () => {
      if (openPage.current === flush) openPage.current = null
      closing.current = saver.flush()
      editor.state.doc.descendants((node) => {
        const upload = node.attrs.adding && uploadOf(node.attrs.adding)
        if (upload && !upload.problem)
          void latest.current.attachLater(saver.id, upload.name, upload.finished)
      })
    }
  }, [saver, editor, openPage, closing])

  // Shows what another computer wrote, unless something here isn't saved yet.
  const seen = useRef(revision)
  useEffect(() => {
    if (seen.current === revision) return
    seen.current = revision
    let active = true
    const busy = () => {
      let adding = false
      editor.state.doc.descendants((node) => {
        adding ||= !!node.attrs.adding
      })
      return !saver.settled || adding
    }
    if (busy()) return
    services.read(saver.id).then(
      (found) => {
        if (!active || found.rev === saver.rev || busy()) return
        saver.rev = found.rev
        now.current = { title: found.page.title, icon: found.page.icon }
        setTitle(found.page.title)
        setIcon(found.page.icon)
        const { from, to } = editor.state.selection
        const focused = editor.isFocused
        editor.commands.setContent(readMarkdown(found.body), { emitUpdate: false })
        const end = editor.state.doc.content.size
        if (focused)
          editor.commands.setTextSelection({ from: Math.min(from, end), to: Math.min(to, end) })
        onDisk.current = JSON.stringify([found.page.title, found.page.icon, write(editor)])
      },
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [revision, editor, saver, services, write])

  const { fresh, setFresh } = notes
  useEffect(() => {
    if (fresh !== note.page.id) return
    setFresh(null)
    if (note.page.title) writeAt(editor, 'end')
    else heading.current?.focus()
  }, [fresh, setFresh, note.page, editor])

  // The title grows with what is in it.
  useLayoutEffect(() => {
    const field = heading.current
    if (!field) return
    const fit = () => {
      field.style.height = 'auto'
      field.style.height = `${field.scrollHeight}px`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(field.parentElement!)
    return () => observer.disconnect()
  }, [title])

  const above = tree.above(note.page.id)
  const inside = tree.children(note.page.id)
  const linkedFrom = (pages ?? []).filter(
    (page) => !page.deleted && page.id !== note.page.id && page.links.includes(note.page.id),
  )
  return (
    <>
      <ScreenHeader
        bordered={false}
        className="note-header"
        title={
          <nav aria-label="Where this page is" className="note-path">
            {notes.back && (
              <IconButton label="Back" className="-ml-1.5" onClick={notes.back}>
                <ArrowLeft size={15} aria-hidden />
              </IconButton>
            )}
            <button
              type="button"
              onClick={() => notes.open(inTrash ? { kind: 'trash' } : { kind: 'all' })}
            >
              {inTrash ? 'Trash' : 'Notes'}
            </button>
            {above.map((page) => (
              <button
                key={page.id}
                type="button"
                onClick={() => notes.open({ kind: 'page', id: page.id })}
              >
                {titleOf(page)}
              </button>
            ))}
            <span aria-current="page">{title.trim() || untitled}</span>
          </nav>
        }
      >
        {!inTrash && (
          <div className="flex shrink-0 items-center gap-0.5">
            <IconButton
              label={listed.starred ? 'Remove star' : 'Add star'}
              aria-pressed={listed.starred}
              onClick={() => void notes.star(note.page.id, !listed.starred)}
            >
              <Star
                size={16}
                className={listed.starred ? 'fill-current text-star' : undefined}
                aria-hidden
              />
            </IconButton>
            <IconButton label={copied ? 'Copied' : 'Copy page'} onClick={() => void copy()}>
              {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
            </IconButton>
            <span role="status" className="sr-only">
              {copied ? 'Page copied' : ''}
            </span>
            <Dropdown
              trigger={
                <IconButton label="More">
                  <MoreHorizontal size={16} aria-hidden />
                </IconButton>
              }
            >
              <MenuItem onClick={() => void notes.create({ parent: note.page.id })}>
                <Plus size={14} aria-hidden /> New page inside
              </MenuItem>
              <MenuItem onClick={() => setMoving(true)}>
                <FolderInput size={14} aria-hidden /> Move to…
              </MenuItem>
              <MenuItem
                danger
                onClick={() => {
                  notes.open(
                    above.length ? { kind: 'page', id: above.at(-1)!.id } : { kind: 'all' },
                    { replace: true },
                  )
                  void notes.trash(listed)
                }}
              >
                <Trash2 size={14} aria-hidden /> Move to Trash
              </MenuItem>
            </Dropdown>
          </div>
        )}
      </ScreenHeader>
      {problem && (
        <Notice
          layout="bar"
          title="Your last changes aren’t saved yet."
          action={{ label: 'Try again', run: () => void saver.flush() }}
        >
          {problem}
        </Notice>
      )}
      {inTrash && (
        <Notice
          layout="bar"
          tone="info"
          title="This page is in Trash."
          action={{ label: 'Restore', run: () => void notes.restore(note.page.id) }}
        />
      )}
      <div
        className="note-scroll"
        onDragOver={(event) => {
          if (!inTrash && event.dataTransfer.types.includes('Files')) event.preventDefault()
        }}
        onDrop={(event) => {
          // Beside or below the text; drops on the text itself are placed by the editor.
          if (event.defaultPrevented || inTrash || !event.dataTransfer.files.length) return
          event.preventDefault()
          addFiles(editor, [...event.dataTransfer.files], editor.state.doc.content.size)
        }}
      >
        <article className="note-page">
          <IconPicker
            icon={icon}
            disabled={inTrash}
            choose={(next) => {
              now.current.icon = next
              setIcon(next)
              change(editor)
            }}
          />
          <textarea
            ref={heading}
            className="note-title"
            aria-label="Page title"
            placeholder={untitled}
            rows={1}
            value={title}
            readOnly={inTrash}
            onChange={(event) => {
              const next = event.currentTarget.value.replace(/[\r\n]+/g, ' ')
              now.current.title = next
              setTitle(next)
              change(editor)
            }}
            onKeyDown={(event) => {
              const field = event.currentTarget
              const end = field.selectionStart === field.value.length
              if (event.nativeEvent.isComposing) return
              if (event.key !== 'Enter' && !(event.key === 'ArrowDown' && end)) return
              event.preventDefault()
              writeAt(editor, 'start')
            }}
          />
          <div className="note-editor">
            <EditorContent editor={editor} />
            {!inTrash && <TableTools editor={editor} />}
          </div>
          <button
            type="button"
            className="note-below"
            aria-hidden
            tabIndex={-1}
            onClick={() => writeAt(editor, 'end')}
          />
          <PageList title="Pages inside" pages={inside} />
          <PageList title="Linked from" pages={linkedFrom} />
        </article>
      </div>
      {!inTrash && (
        <>
          <SelectionToolbar editor={editor} linking={linking} setLinking={setLinking} />
          <EditorSuggestions
            ref={suggestions}
            editor={editor}
            page={listed}
            addFiles={(kind: NoteFileKind) => {
              picker.current!.accept = acceptedFiles(kind)
              picker.current!.click()
            }}
          />
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              addFiles(editor, [...(event.currentTarget.files ?? [])])
              event.currentTarget.value = ''
            }}
          />
        </>
      )}
      {moving && <MoveDialog page={listed} close={() => setMoving(false)} />}
    </>
  )
}

function PageList({ title, pages }: { title: string; pages: readonly NotePage[] }): ReactNode {
  const { open } = useNotes()
  if (!pages.length) return null
  return (
    <section className="note-related" aria-label={title}>
      <h3>{title}</h3>
      {pages.map((page) => (
        <button key={page.id} type="button" onClick={() => open({ kind: 'page', id: page.id })}>
          <PageIcon icon={page.icon} />
          <span>{titleOf(page)}</span>
          <small>{page.preview}</small>
        </button>
      ))}
    </section>
  )
}
