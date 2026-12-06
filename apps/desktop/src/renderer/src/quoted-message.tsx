import {
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from '@tiptap/react'
import { ComposeQuote } from './ComposeQuote'
import { quoteBlock, quoteMarker, type ComposeQuote as Quote } from './compose-quote-format'
import { sanitizeQuotedHtml } from './quoted-message-html'
import { htmlText } from './message-text'

/** Older local drafts used a loose attribution and blockquote. Fold those on reopen, too. */
export function prepareQuotedDraft(html: string): string {
  const template = document.createElement('template')
  template.innerHTML = html
  if (template.content.querySelector('[' + quoteMarker + ']')) return html
  const elements = Array.from(template.content.children)
  for (let index = 0; index < elements.length - 1; index++) {
    const attribution = elements[index]
    const body = elements[index + 1]
    const header = htmlText(attribution.innerHTML)
    const forward = /^---------- Forwarded message ----------\nFrom: /.test(header)
    if (
      attribution.tagName !== 'P' ||
      !(forward || (body.tagName === 'BLOCKQUOTE' && /^On .+ wrote:$/.test(header)))
    )
      continue
    const replacement = document.createElement('template')
    replacement.innerHTML = quoteBlock({
      mode: forward ? 'forward' : 'reply',
      header,
      text: htmlText(body.innerHTML),
      html: sanitizeQuotedHtml(body.innerHTML),
    })
    attribution.replaceWith(replacement.content)
    body.remove()
    break
  }
  return template.innerHTML
}

function QuotedMessageView({ node, deleteNode, editor }: ReactNodeViewProps) {
  return (
    <NodeViewWrapper contentEditable={false}>
      <ComposeQuote
        quote={node.attrs as Quote}
        onRemove={editor.isEditable ? deleteNode : undefined}
      />
    </NodeViewWrapper>
  )
}

/** Tables, colours, and images survive edits and autosave rather than being flattened by Tiptap. */
export const QuotedMessage = Node.create({
  name: 'quotedMessage',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      mode: {
        default: 'reply',
        parseHTML: (element) =>
          element.getAttribute(quoteMarker) === 'forward' ? 'forward' : 'reply',
        renderHTML: () => ({}),
      },
      header: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-quote-header') || '',
        renderHTML: () => ({}),
      },
      text: {
        default: '',
        parseHTML: (element) =>
          element.getAttribute('data-quote-text') || element.textContent || '',
        renderHTML: () => ({}),
      },
      html: {
        default: '',
        parseHTML: (element) =>
          sanitizeQuotedHtml(element.querySelector('blockquote')?.innerHTML || ''),
        renderHTML: () => ({}),
      },
    }
  },
  parseHTML() {
    return [{ tag: 'div[' + quoteMarker + ']', priority: 100 }]
  },
  renderHTML({ node }) {
    const host = document.implementation.createHTMLDocument('').createElement('div')
    host.innerHTML = quoteBlock({
      ...(node.attrs as Quote),
      html: sanitizeQuotedHtml(node.attrs.html),
    })
    return host.firstElementChild as HTMLElement
  },
  renderText: ({ node }) =>
    node.attrs.header +
    '\n' +
    (node.attrs.mode === 'forward' ? node.attrs.text : node.attrs.text.replace(/^/gm, '> ')),
  addNodeView() {
    return ReactNodeViewRenderer(QuotedMessageView)
  },
})
