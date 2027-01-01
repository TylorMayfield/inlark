import {
  BlockQuote,
  Bookmark,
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
  Mail,
  Minus,
  NumberedList,
  Table,
  TestTube,
  TextLines,
  Ticket,
  UserRound,
  Video,
  type IconComponent,
} from '@inlark/ui/icons'
import type { Editor } from '@tiptap/react'
import { useEffect, useRef, useState, type Ref } from 'react'
import type { NotePage } from './contracts'
import { LinkMenu } from './LinkMenu'
import type { NoteLinkKind } from './links'
import { type NoteFileKind } from './model'
import { useNotes } from './runtime'
import { tableActions } from './table-actions'
import { changeTable, inTable, insertTable } from './tables'
import { SuggestionMenu, type Suggestion, type SuggestionKeys } from './SuggestionMenu'

type Match = { kind: 'block' | 'page'; query: string; from: number; to: number }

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
    label: 'Table',
    words: 'rows columns grid cells',
    icon: Table,
    run: insertTable,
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
  /** Set when one kind of link was chosen from the menu, for the brackets that start here. */
  const [only, setOnly] = useState<{ kind: NoteLinkKind; from: number }>()
  /** Where Escape was pressed. The same text doesn't bring the menu back. */
  const dismissed = useRef<number | null>(null)

  useEffect(() => {
    const update = () => {
      const next = editor.view.hasFocus() ? currentMatch(editor) : null
      if (!next || next.from !== dismissed.current) {
        if (!next) {
          dismissed.current = null
          setOnly(undefined)
        }
        setMatch((now) =>
          now && next && now.from === next.from && now.query === next.query ? now : next,
        )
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

  if (!match) return null
  const dismiss = () => {
    dismissed.current = match.from
    setMatch(null)
  }
  if (match.kind === 'page')
    return (
      <LinkMenu
        ref={ref}
        key={match.from}
        editor={editor}
        from={match.from}
        query={match.query}
        only={only?.from === match.from ? only.kind : undefined}
        page={page}
        link={(node) =>
          replace(match)
            .insertContent([node, { type: 'text', text: ' ' }])
            .run()
        }
        create={(title) => void createLinked(match, title, page.id, false)}
        dismiss={dismiss}
      />
    )

  const items: Suggestion[] = []
  /** In a cell there is only text, so the menu is about the table. */
  const cell = inTable(editor)
  const query = match.query.toLowerCase().replaceAll('-', ' ')
  const all: (Omit<Block, 'run'> & { run: () => void })[] = [
    ...(cell ? tableActions : []).map(({ action, label, words, icon }) => ({
      label,
      words,
      icon,
      run: () => {
        replace(match).run()
        changeTable(editor, action)
      },
    })),
    ...(cell ? [] : blocks).map((block) => ({
      ...block,
      run: () => {
        replace(match).run()
        block.run(editor)
      },
    })),
    ...(cell
      ? []
      : ([
          ['Image', 'picture photo', Image, 'image'],
          ['Video', 'movie recording', Video, 'video'],
          ['PDF', 'document file', FilePdf, 'pdf'],
        ] as const)
    ).map(([label, words, icon, kind]) => ({
      label,
      words,
      icon,
      run: () => {
        replace(match).run()
        addFiles(kind)
      },
    })),
    ...(
      [
        ['Link to page', 'mention wiki', Link2, 'page', '[['],
        ['Contact', 'link person people mention', UserRound, 'contact'],
        ['Bookmark', 'link raindrop web', Bookmark, 'bookmark'],
        ['Jira ticket', 'link issue', Ticket, 'ticket'],
        ['Zephyr test', 'link case cycle', TestTube, 'test'],
        ['Email', 'link mail message conversation', Mail, 'email'],
      ] as const
    ).map(([label, words, icon, kind, mark]) => ({
      label,
      words,
      icon,
      mark,
      run: () => {
        setOnly({ kind, from: match.from })
        replace(match).insertContent('[[').run()
      },
    })),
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

  return (
    <SuggestionMenu
      ref={ref}
      // A new word starts at the top again.
      key={`${match.from}:${match.query}`}
      editor={editor}
      from={match.from}
      label="Add to this page"
      items={items}
      dismiss={dismiss}
    />
  )
}
