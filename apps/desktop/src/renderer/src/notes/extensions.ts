import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Node, mergeAttributes, type Extensions } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { tableNodes } from './tables'

/** A picture, video or PDF on a line of its own. */
export const NoteMedia = Node.create({
  name: 'noteMedia',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    src: { default: '' },
    name: { default: '' },
    /** Set while the file is still being added. It has no `src` until then. */
    adding: { default: null, rendered: false },
  }),
  parseHTML: () => [{ tag: 'div[data-note-media]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'div',
    mergeAttributes({ 'data-note-media': '' }, HTMLAttributes),
  ],
})

/** A link to another page. It shows what that page is called now. */
export const PageLink = Node.create({
  name: 'pageLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({
    id: { default: '' },
    /** What it was called when this was written, for when the page is gone. */
    label: { default: '' },
  }),
  parseHTML: () => [{ tag: 'span[data-page-link]' }],
  renderHTML: ({ HTMLAttributes, node }) => [
    'span',
    mergeAttributes({ 'data-page-link': '' }, HTMLAttributes),
    String(node.attrs.label),
  ],
  renderText: ({ node }) => String(node.attrs.label),
})

/** A link to a contact, ticket, test or email. Its address says which; see links.ts. */
export const ItemLink = Node.create({
  name: 'itemLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({
    href: { default: '' },
    label: { default: '' },
  }),
  parseHTML: () => [{ tag: 'span[data-item-link]' }],
  renderHTML: ({ HTMLAttributes, node }) => [
    'span',
    mergeAttributes({ 'data-item-link': '' }, HTMLAttributes),
    String(node.attrs.label),
  ],
  renderText: ({ node }) => String(node.attrs.label),
})

/** Everything a page can hold. Each of these can be written as Markdown; see markdown.ts. */
export const noteExtensions = (
  views: { media: Node; pageLink: Node; itemLink: Node } = {
    media: NoteMedia,
    pageLink: PageLink,
    itemLink: ItemLink,
  },
): Extensions => [
  StarterKit.configure({
    underline: false,
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    link: { openOnClick: false, defaultProtocol: 'https' },
    dropcursor: { color: 'var(--accent)', width: 2 },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  ...tableNodes,
  views.media,
  views.pageLink,
  views.itemLink,
]
