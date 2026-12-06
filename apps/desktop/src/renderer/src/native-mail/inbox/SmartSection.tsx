import {
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Mail as MailGlyph,
  Star,
  UserRound,
  type IconComponent,
} from '@inlark/ui/icons'
import { useState, type ReactNode } from 'react'
import {
  NativeMessageRow as MessageRow,
  type MessageRowActions,
  type MessageRowSelection,
} from '../../NativeMessageRow'
import type { SmartGroup } from '../../smart-inbox'
import type { NativeMessage } from '../contracts'

export const smartSections: Record<SmartGroup, [string, IconComponent]> = {
  priority: ['Priority', BadgeCheck],
  starred: ['Starred', Star],
  people: ['People', UserRound],
  notifications: ['Notifications', MailGlyph],
  newsletters: ['Newsletters', FileText],
  seen: ['Seen', Check],
}
export function SmartSection({
  group,
  entries,
  defaultOpen,
  selected,
  choose,
  actions,
  selection,
  unsubscribe,
}: {
  group: SmartGroup
  entries: NativeMessage[]
  defaultOpen: boolean
  selected: string
  choose: (id: string) => void
  actions?: MessageRowActions
  selection: (item: NativeMessage) => MessageRowSelection
  unsubscribe?: (item: NativeMessage) => ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [name, Icon] = smartSections[group]
  const unread = entries.filter((entry) => entry.keywords && !entry.keywords.$seen).length
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <section aria-label={name} className="border-b border-border-strong/70 last:border-b-0">
      <h3 data-mail-motion={'heading-' + group} className="sticky top-0 z-10">
        <button
          type="button"
          className="flex w-full items-center gap-2 bg-sidebar px-4 py-2 text-left text-xs font-semibold hover:bg-hover focus-visible:outline-2"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <Chevron size={13} className="text-muted" aria-hidden />
          <Icon
            size={15}
            className={group === 'priority' ? 'text-primary' : 'text-muted'}
            aria-hidden
          />
          {name}
          <span className="ml-auto text-[10px] font-normal tabular-nums text-muted">
            {entries.length} {entries.length === 1 ? 'message' : 'messages'}
            {unread > 0 ? ` · ${unread} unread` : ''}
          </span>
        </button>
      </h3>
      {open && (
        <ul>
          {entries.map((item) => (
            <MessageRow
              key={item.id}
              item={item}
              picked={selected === item.id}
              choose={() => choose(item.id)}
              actions={actions}
              selection={selection(item)}
              unsubscribe={unsubscribe?.(item)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
