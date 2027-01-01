import { Button } from '@inlark/ui'
import {
  BlockQuote,
  Bold,
  BulletList,
  CheckSquare,
  CodeBrackets,
  Heading1,
  Heading2,
  Italic,
  Link2,
  Strikethrough,
  type IconComponent,
} from '@inlark/ui/icons'
import { useEditorState, type Editor } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import { useState } from 'react'
import { linkTarget } from '../link-target'
import { inTable } from './tables'

/** Formatting for the selected text. */
export function SelectionToolbar({
  editor,
  linking,
  setLinking,
}: {
  editor: Editor
  linking: boolean
  setLinking: (open: boolean) => void
}) {
  const on = useEditorState({
    editor,
    selector: ({ editor: now }) => ({
      bold: now.isActive('bold'),
      italic: now.isActive('italic'),
      strike: now.isActive('strike'),
      code: now.isActive('code'),
      link: now.isActive('link'),
      h1: now.isActive('heading', { level: 1 }),
      h2: now.isActive('heading', { level: 2 }),
      bullets: now.isActive('bulletList'),
      tasks: now.isActive('taskList'),
      quote: now.isActive('blockquote'),
      cell: inTable(now),
    }),
  })
  const tool = (label: string, Icon: IconComponent, active: boolean, run: () => void) => (
    <button type="button" aria-label={label} title={label} aria-pressed={active} onClick={run}>
      <Icon size={15} aria-hidden />
    </button>
  )
  return (
    <BubbleMenu
      editor={editor}
      className="note-toolbar"
      options={{ placement: 'top', offset: 8, onHide: () => setLinking(false) }}
      shouldShow={({ editor: now, state, view, element }) =>
        now.isEditable &&
        !state.selection.empty &&
        !('node' in state.selection) &&
        !now.isActive('codeBlock') &&
        (view.hasFocus() || element.contains(document.activeElement)) &&
        !!state.doc.textBetween(state.selection.from, state.selection.to).trim()
      }
      role="toolbar"
      aria-label="Formatting"
      onMouseDown={(event) => {
        if (!(event.target as Element).closest('input')) event.preventDefault()
      }}
    >
      {linking ? (
        <LinkField editor={editor} close={() => setLinking(false)} />
      ) : (
        <>
          {tool('Bold', Bold, on.bold, () => editor.chain().focus().toggleBold().run())}
          {tool('Italic', Italic, on.italic, () => editor.chain().focus().toggleItalic().run())}
          {tool('Strikethrough', Strikethrough, on.strike, () =>
            editor.chain().focus().toggleStrike().run(),
          )}
          {tool('Code', CodeBrackets, on.code, () => editor.chain().focus().toggleCode().run())}
          {tool('Link', Link2, on.link, () => setLinking(true))}
          {!on.cell && (
            <>
              <i aria-hidden />
              {tool('Heading 1', Heading1, on.h1, () =>
                editor.chain().focus().toggleHeading({ level: 1 }).run(),
              )}
              {tool('Heading 2', Heading2, on.h2, () =>
                editor.chain().focus().toggleHeading({ level: 2 }).run(),
              )}
              {tool('Bulleted list', BulletList, on.bullets, () =>
                editor.chain().focus().toggleBulletList().run(),
              )}
              {tool('To-do list', CheckSquare, on.tasks, () =>
                editor.chain().focus().toggleTaskList().run(),
              )}
              {tool('Quote', BlockQuote, on.quote, () =>
                editor.chain().focus().toggleBlockquote().run(),
              )}
            </>
          )}
        </>
      )}
    </BubbleMenu>
  )
}

function LinkField({ editor, close }: { editor: Editor; close: () => void }) {
  const [before] = useState(() => String(editor.getAttributes('link').href ?? ''))
  const [address, setAddress] = useState(before)
  const target = linkTarget(address)
  const text = () => editor.chain().focus().extendMarkRange('link')
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (!target) return
        text().setLink({ href: target }).run()
        close()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        close()
        editor.commands.focus()
      }}
    >
      <input
        type="text"
        aria-label="Web address"
        placeholder="Paste a web address"
        value={address}
        onChange={(event) => setAddress(event.currentTarget.value)}
        autoFocus
        spellCheck={false}
      />
      <Button type="submit" size="small" variant="primary" disabled={!target}>
        Link
      </Button>
      {before && (
        <Button
          size="small"
          variant="ghost"
          onClick={() => {
            text().unsetLink().run()
            close()
          }}
        >
          Remove
        </Button>
      )}
    </form>
  )
}
