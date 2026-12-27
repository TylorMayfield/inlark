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
import type { SmartGroup } from '../../smart-inbox'
import type { NativeMessage } from '../contracts'

export const smartSections: Record<SmartGroup, [string, IconComponent]> = {
  priority: ['Priority', BadgeCheck],
  starred: ['Starred', Star],
  people: ['People', UserRound],
  notifications: ['Updates', MailGlyph],
  newsletters: ['Newsletters', FileText],
  seen: ['Seen', Check],
}
export function SmartSection({
  group,
  entries,
  row,
}: {
  group: SmartGroup
  entries: NativeMessage[]
  row: (item: NativeMessage) => ReactNode
}) {
  const [open, setOpen] = useState(group !== 'seen')
  const [name] = smartSections[group]
  const unread = entries.filter((entry) => entry.keywords && !entry.keywords.$seen).length
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <section aria-label={name}>
      <h3 data-mail-motion={'heading-' + group} className="sticky top-0 z-10">
        <button
          type="button"
          className="flex w-full items-center gap-2 bg-background px-5 pt-5 pb-1.5 text-left text-[13px] font-semibold text-strong focus-visible:outline-2"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {name}
          <span className="text-[11px] font-normal tabular-nums text-muted">
            {entries.length} {entries.length === 1 ? 'message' : 'messages'}
            {unread > 0 ? ` · ${unread} unread` : ''}
          </span>
          <Chevron size={13} className="text-muted" aria-hidden />
        </button>
      </h3>
      {open && <ul>{entries.map(row)}</ul>}
    </section>
  )
}
