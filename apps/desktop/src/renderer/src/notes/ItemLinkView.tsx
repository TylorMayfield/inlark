import { useQuery } from '@tanstack/react-query'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { useJira, useJiraAccount } from '../jira/runtime'
import { ItemLink } from './extensions'
import { linkedItem, ticketSite, type NoteItem } from './links'
import { itemIcons, useOpenItem } from './outside'

const places: Record<NoteItem['kind'], string> = {
  contact: 'Open in Contacts',
  ticket: 'Open in Jira',
  test: 'Open in Zephyr',
  cycle: 'Open in Zephyr',
  email: 'Open in Mail',
}

/** A pasted address only has the ticket's key, so its title is asked for. */
function PastedTicket({ item }: { item: NoteItem & { kind: 'ticket' } }) {
  const { client, services } = useJira()
  const account = useJiraAccount().data
  const { data } = useQuery(
    {
      queryKey: ['ticket', item.key],
      queryFn: () => services.ticket(item.key),
      staleTime: 5 * 60_000,
      enabled: account?.site.toLowerCase() === ticketSite(item.url),
    },
    client,
  )
  return <>{data ? `${item.key} ${data.summary}` : item.key}</>
}

function Link({ node, selected }: ReactNodeViewProps) {
  const open = useOpenItem()
  const label = String(node.attrs.label)
  const item = linkedItem(String(node.attrs.href))
  const Icon = item && itemIcons[item.kind]
  const bare = item?.kind === 'ticket' && (!label || label === item.key || label === item.url)
  return (
    <NodeViewWrapper as="span" className="note-page-link" data-selected={selected || undefined}>
      <a
        role="link"
        tabIndex={-1}
        draggable={false}
        title={item && places[item.kind]}
        onClick={(event) => {
          event.preventDefault()
          if (item) void open(item, label)
        }}
      >
        {Icon && <Icon size={15} strokeWidth={1.65} aria-hidden />}
        {bare ? <PastedTicket item={item} /> : label || 'Untitled'}
      </a>
    </NodeViewWrapper>
  )
}

export const ItemLinkWithView = ItemLink.extend({
  addNodeView: () => ReactNodeViewRenderer(Link, { as: 'span' }),
})
