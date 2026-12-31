import {
  BlockQuote,
  BulletList,
  CheckSquare,
  CodeBrackets,
  FilePdf,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Image,
  Link2,
  Minus,
  NumberedList,
  Plus,
  TextLines,
  Video,
  type IconComponent,
} from '@inlark/ui/icons'
import type { Editor } from '@tiptap/react'
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import { createPortal } from 'react-dom'
import type { NotePage } from './contracts'
import { pagesNamed, titleOf, type NoteFileKind } from './model'
import { PageIcon } from './PageIcon'
import { useNotes } from './runtime'

export type SuggestionKeys = { press: (event: KeyboardEvent) => boolean }
type Match = { kind: 'block' | 'page'; query: string; from: number; to: number }
type Item = { id: string; label: string; detail?: string; icon: ReactNode; run: () => void }

/** What is being typed right before the cursor: a `/command` or a `[[page name`. */
export function suggestionAt(text: string) {
  const page = /\[\[([^[\]]{0,80})$/.exec(text)
  if (page) return { kind: 'page' as const, query: page[1]!, length: page[0].length }
  const block = /(?:^|\s)\/([^\s/]{0,20})$/.exec(text)
  if (block) return { kind: 'block' as const, query: block[1]!, length: block[1]!.length + 1 }
  return undefined
}

function currentMatch(editor: Editor): Match | null {
  const { selection } = editor.state
  const { $from } = selection
  if (!selection.empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return null
  if (!editor.isEditable || editor.isActive('code')) return null
  const found = suggestionAt($from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc'))
  return (
    (found && {
      kind: found.kind,
      query: found.query,
      from: $from.pos - found.length,
      to: $from.pos,
    }) ??
    null
  )
}

type Block = {
  label: string
  /** Other words it is found by. */
  words: string
  icon: IconComponent
  mark?: string
  run: (editor: Editor) => void
}
const blocks: Block[] = [
  {
    label: 'Text',
    words: 'paragraph plain',
    icon: TextLines,
    run: (editor) => editor.chain().focus().clearNodes().run(),
  },
  ...([Heading1, Heading2, Heading3] as const).map((icon, at): Block => ({
    label: `Heading ${at + 1}`,
    words: `h${at + 1} title`,
    icon,
    mark: '#'.repeat(at + 1),
    run: (editor) =>
      editor
        .chain()
        .focus()
        .setHeading({ level: (at + 1) as 1 | 2 | 3 })
        .run(),
  })),
  {
    label: 'Bulleted list',
    words: 'ul unordered points',
    icon: BulletList,
    mark: '-',
    run: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    label: 'Numbered list',
    words: 'ol ordered',
    icon: NumberedList,
    mark: '1.',
    run: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
  {
    label: 'To-do list',
    words: 'todo task check box',
    icon: CheckSquare,
    mark: '[ ]',
    run: (editor) => editor.chain().focus().toggleTaskList().run(),
  },
  {
    label: 'Quote',
    words: 'blockquote',
    icon: BlockQuote,
    mark: '>',
    run: (editor) => editor.chain().focus().toggleBlockquote().run(),
  },
  {
    label: 'Code',
    words: 'block snippet',
    icon: CodeBrackets,
    mark: '```',
    run: (editor) => editor.chain().focus().toggleCodeBlock().run(),
  },
  {
    label: 'Divider',
    words: 'line rule separator',
    icon: Minus,
    mark: '---',
    run: (editor) => editor.chain().focus().setHorizontalRule().run(),
  },
]

export function EditorSuggestions({
  editor,
  page,
  addFiles,
  ref,
}: {
  editor: Editor
  page: NotePage
  addFiles: (kind: NoteFileKind) => void
  ref: Ref<SuggestionKeys>
}) {
  const notes = useNotes()
  const [match, setMatch] = useState<Match | null>(null)
  const [active, setActive] = useState(0)
  /** Where Escape was pressed. The same text doesn't bring the menu back. */
  const dismissed = useRef<number | null>(null)
  const popup = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const update = () => {
      const next = editor.view.hasFocus() ? currentMatch(editor) : null
      if (!next || next.from !== dismissed.current) {
        if (!next) dismissed.current = null
        setMatch((now) => {
          if (now?.query !== next?.query || now?.kind !== next?.kind) setActive(0)
          return now && next && now.from === next.from && now.to === next.to ? now : next
        })
      }
    }
    const hide = () => setMatch(null)
    editor.on('transaction', update)
    editor.on('blur', hide)
    return () => {
      editor.off('transaction', update)
      editor.off('blur', hide)
    }
  }, [editor])

  const replace = ({ from, to }: Match) => editor.chain().focus().deleteRange({ from, to })
  const link = (at: Match, target: NotePage) =>
    replace(at)
      .insertContent([
        { type: 'pageLink', attrs: { id: target.id, label: titleOf(target) } },
        { type: 'text', text: ' ' },
      ])
      .run()
  const createLinked = async (at: Match, title: string, parent: string | null, show: boolean) => {
    replace(at).run()
    const made = await notes.create({ title, parent }, { show: false })
    if (!made || editor.isDestroyed) return
    editor
      .chain()
      .insertContent([
        { type: 'pageLink', attrs: { id: made.id, label: title } },
        { type: 'text', text: ' ' },
      ])
      .run()
    if (show) {
      notes.setFresh(made.id)
      notes.open({ kind: 'page', id: made.id })
    }
  }

  const items: Item[] = []
  if (match?.kind === 'page') {
    const query = match.query.trim()
    for (const found of pagesNamed(
      [...notes.tree.byId.values()].filter(({ id }) => id !== page.id),
      query,
    ))
      items.push({
        id: found.id,
        label: titleOf(found),
        detail: notes.tree
          .above(found.id)
          .map((above) => titleOf(above))
          .join(' / '),
        icon: <PageIcon icon={found.icon} />,
        run: () => link(match, found),
      })
    if (query && !items.some(({ label }) => label.toLowerCase() === query.toLowerCase()))
      items.push({
        id: 'new',
        label: `New page “${query}”`,
        icon: <Plus size={16} aria-hidden />,
        run: () => void createLinked(match, query, page.id, false),
      })
  } else if (match) {
    const query = match.query.toLowerCase().replaceAll('-', ' ')
    const all: (Omit<Block, 'run'> & { run: () => void })[] = [
      ...blocks.map((block) => ({
        ...block,
        run: () => {
          replace(match).run()
          block.run(editor)
        },
      })),
      ...(
        [
          ['Image', 'picture photo', Image, 'image'],
          ['Video', 'movie recording', Video, 'video'],
          ['PDF', 'document file', FilePdf, 'pdf'],
        ] as const
      ).map(([label, words, icon, kind]) => ({
        label,
        words,
        icon,
        run: () => {
          replace(match).run()
          addFiles(kind)
        },
      })),
      {
        label: 'Link to page',
        words: 'mention wiki',
        icon: Link2,
        mark: '[[',
        run: () => void replace(match).insertContent('[[').run(),
      },
      {
        label: 'New page inside',
        words: 'subpage create',
        icon: FileText,
        run: () => void createLinked(match, '', page.id, true),
      },
    ]
    for (const { label, words, icon: Icon, mark, run } of all)
      if (` ${label} ${words}`.toLowerCase().replaceAll('-', ' ').includes(` ${query}`))
        items.push({
          id: label,
          label,
          detail: mark,
          icon: <Icon size={16} strokeWidth={1.65} aria-hidden />,
          run,
        })
  }
  const shown = !!match && items.length > 0
  const index = Math.min(active, items.length - 1)

  useImperativeHandle(ref, () => ({
    press: (event) => {
      if (!shown || event.isComposing) return false
      if (event.key === 'ArrowDown') setActive((index + 1) % items.length)
      else if (event.key === 'ArrowUp') setActive((index - 1 + items.length) % items.length)
      else if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab')
        items[index]!.run()
      else if (event.key === 'Escape') {
        dismissed.current = match.from
        setMatch(null)
        event.stopPropagation()
      } else return false
      return true
    },
  }))

  // Placed by the text it belongs to, above it when there is no room below.
  useLayoutEffect(() => {
    const element = popup.current
    if (!shown || !element) return
    const place = () => {
      const at = editor.view.coordsAtPos(Math.min(match.from, editor.state.doc.content.size))
      const { offsetWidth: width, offsetHeight: height } = element
      const above = at.bottom + height + 14 > window.innerHeight && at.top > height + 14
      element.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - width - 8))}px`
      element.style.top = `${above ? at.top - height - 6 : at.bottom + 6}px`
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [shown, match, items.length, editor])
  useEffect(() => {
    popup.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  if (!shown) return null
  return createPortal(
    <div
      ref={popup}
      className="note-suggestions"
      role="listbox"
      aria-label={match.kind === 'page' ? 'Pages' : 'Add to this page'}
      // The cursor stays in the text.
      onMouseDown={(event) => event.preventDefault()}
    >
      {items.map((item, at) => (
        <div
          key={item.id}
          role="option"
          aria-selected={at === index}
          onMouseMove={() => at !== index && setActive(at)}
          onClick={item.run}
        >
          {item.icon}
          <span>{item.label}</span>
          {item.detail && <small>{item.detail}</small>}
        </div>
      ))}
      <span role="status" className="sr-only">
        {items[index]?.label}
      </span>
    </div>,
    document.body,
  )
}
