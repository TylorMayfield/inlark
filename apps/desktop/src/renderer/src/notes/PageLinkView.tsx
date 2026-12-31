import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { PageLink } from './extensions'
import { titleOf } from './model'
import { PageIcon } from './PageIcon'
import { useNotes } from './runtime'

function Link({ node, selected }: ReactNodeViewProps) {
  const { pages, open } = useNotes()
  const id = String(node.attrs.id)
  const page = pages?.find((other) => other.id === id)
  const gone = !!pages && !page
  return (
    <NodeViewWrapper as="span" className="note-page-link" data-selected={selected || undefined}>
      <a
        role="link"
        tabIndex={-1}
        draggable={false}
        data-gone={gone || !!page?.deleted || undefined}
        title={
          gone ? 'This page doesn’t exist' : page?.deleted ? 'This page is in Trash' : undefined
        }
        onClick={(event) => {
          event.preventDefault()
          if (page) open({ kind: 'page', id })
        }}
      >
        <PageIcon icon={page?.icon} size={15} />
        {page ? titleOf(page) : String(node.attrs.label) || id}
      </a>
    </NodeViewWrapper>
  )
}

export const PageLinkWithView = PageLink.extend({
  addNodeView: () => ReactNodeViewRenderer(Link, { as: 'span' }),
})
