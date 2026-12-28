import {
  Dropdown,
  IconButton,
  MenuItem,
  useContextMenuTrigger,
  type ContextMenuEntry,
} from '@inlark/ui'
import { ChevronDown, ChevronRight, MoreHorizontal } from '@inlark/ui/icons'
import type { ReactNode } from 'react'
import { NativeMessageRow } from '../../NativeMessageRow'
import { AccountBadge } from '../accounts/AccountBadge'
import type { ImportanceReason } from '../inbox/importance'
import { ReasonIcon } from '../inbox/ReasonIcon'
import type { NativeMessage } from '../contracts'
import { isUnread, topicLimit, topicPart, type TrackedRow, type TrackedTopic } from './tracking'
import './tracking.css'

function shortDate(value?: string | null): string {
  const date = new Date(value ?? '')
  if (Number.isNaN(date.valueOf())) return ''
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export type TrackingView = {
  topics: TrackedTopic[]
  problem?: 'all' | 'older'
  retry: () => void
  /** What an unread message asks for, such as a sign-in code or an action. */
  attention: (message: NativeMessage) => ImportanceReason | undefined
  topicMenu: (topic: TrackedTopic) => ContextMenuEntry[]
  /** For mail that isn't in the inbox list, so its usual actions don't apply. */
  rowMenu: (topic: TrackedTopic, row: TrackedRow) => ContextMenuEntry[]
  openRow: (topic: TrackedTopic, row: TrackedRow) => void
  selected: string
}

function TopicRow({
  topic,
  open,
  toggle,
  menu,
  attention,
  children,
}: {
  topic: TrackedTopic
  open: boolean
  toggle: () => void
  menu: ContextMenuEntry[]
  /** The newest unread message that asks for something, shown ahead of newer mail. */
  attention?: { reason: ImportanceReason; message: NativeMessage }
  children: ReactNode
}) {
  const contextMenu = useContextMenuTrigger(menu, `Actions for ${topic.name}`)
  const latest = attention?.message ?? topic.rows[0]?.message
  const sender = latest?.from?.[0]?.name || latest?.from?.[0]?.email
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <li>
      <div
        className="mail-bundle mail-topic"
        data-mail-motion={topicPart(topic.id)}
        {...contextMenu}
      >
        <button
          type="button"
          data-mail-bundle={topicPart(topic.id)}
          aria-expanded={open}
          className="mail-topic-open"
          onClick={toggle}
        >
          <span className="grid place-items-center">
            {topic.unread > 0 && <span className="size-1.5 rounded-full bg-primary" aria-hidden />}
          </span>
          <span className="grid min-w-0 gap-0.5">
            <span className="flex min-w-0 items-baseline gap-2.5">
              <span
                className={`truncate ${topic.unread ? 'font-semibold text-strong' : 'text-foreground'}`}
              >
                {topic.name}
              </span>
              <span className="shrink-0 text-[12px] tabular-nums text-muted">
                {topic.unread > 0
                  ? `${topic.unread} unread`
                  : topic.rows.length === 1
                    ? '1 conversation'
                    : topic.rows.length > 1 && `${topic.rows.length} conversations`}
              </span>
            </span>
            <span className="mail-topic-latest flex min-w-0 gap-2.5">
              {attention && <ReasonIcon reason={attention.reason} />}
              <span className="min-w-0 truncate text-muted">
                {latest
                  ? [sender, latest.subject || '(No subject)'].filter(Boolean).join(': ')
                  : 'No emails yet'}
              </span>
            </span>
          </span>
          <span className="mail-bundle-date">{shortDate(latest?.receivedAt)}</span>
          <Chevron size={13} className="text-muted" aria-hidden />
        </button>
        <span className="mail-topic-menu">
          <Dropdown
            trigger={
              <IconButton
                label={`Options for ${topic.name}`}
                className="grid size-7 min-h-7 place-items-center rounded p-0 text-muted hover:text-strong"
              >
                <MoreHorizontal size={16} aria-hidden />
              </IconButton>
            }
          >
            {menu.map((item, index) =>
              'separator' in item ? (
                <div key={index} role="separator" className="my-1 h-px bg-border" />
              ) : (
                <MenuItem
                  key={item.label}
                  disabled={item.disabled}
                  onClick={() => void item.onSelect()}
                >
                  {item.icon} {item.label}
                </MenuItem>
              ),
            )}
          </Dropdown>
        </span>
      </div>
      {open && <div className="mail-bundle-messages">{children}</div>}
    </li>
  )
}

function topicAttention(topic: TrackedTopic, view: TrackingView) {
  for (const { message } of topic.rows) {
    const reason = isUnread(message) && view.attention(message)
    if (reason) return { reason, message }
  }
  return undefined
}

const quiet =
  'rounded-md px-2 py-1.5 text-xs text-muted hover:bg-hover hover:text-foreground focus-visible:outline-2'

/** The topics being tracked, each with its latest news. Opening one lists its conversations. */
export function TrackingSection({
  view,
  open,
  toggle,
  row,
}: {
  view: TrackingView
  open: ReadonlySet<string>
  toggle: (part: string) => void
  /** Draws a conversation that is in the inbox, with all of its usual actions. */
  row: (message: NativeMessage) => ReactNode
}) {
  if (!view.topics.length && !view.problem) return null
  return (
    <section aria-label="Tracking">
      <div
        data-mail-motion="heading-Tracking"
        className="flex min-h-8 items-center px-5 pt-4 pb-1.5"
      >
        <h3 className="text-[14px] font-semibold text-strong">Tracking</h3>
      </div>
      <ul>
        {view.topics.map((topic) => {
          const part = topicPart(topic.id)
          const expanded = open.has(part)
          const shown = open.has('all:' + part) ? topic.rows : topic.rows.slice(0, topicLimit)
          const hidden = topic.rows.length - shown.length
          return (
            <TopicRow
              key={topic.id}
              topic={topic}
              open={expanded}
              toggle={() => toggle(part)}
              menu={view.topicMenu(topic)}
              attention={topicAttention(topic, view)}
            >
              <ul>
                {shown.map((entry) =>
                  entry.place === 'inbox' ? (
                    row(entry.message)
                  ) : (
                    <NativeMessageRow
                      key={entry.message.id}
                      item={entry.message}
                      account={<AccountBadge of={entry.message.id} />}
                      picked={view.selected === entry.message.id}
                      choose={() => view.openRow(topic, entry)}
                      menu={() => view.rowMenu(topic, entry)}
                    />
                  ),
                )}
              </ul>
              {!topic.rows.length && (
                <p className="px-3 py-2 text-[13px] text-muted">
                  New emails for this topic will show up here.
                </p>
              )}
              {hidden > 0 && (
                <button
                  type="button"
                  data-mail-motion={'more-' + part}
                  className={'mx-3 my-1 ' + quiet}
                  onClick={() => toggle('all:' + part)}
                >
                  Show {hidden} older
                </button>
              )}
            </TopicRow>
          )
        })}
      </ul>
      {view.problem && (
        <p className="px-5 py-1.5 text-xs text-muted" role="status">
          {view.problem === 'all'
            ? 'Your tracked emails couldn’t be loaded.'
            : 'Tracked emails outside your inbox couldn’t be checked.'}{' '}
          <button type="button" className={quiet} onClick={view.retry}>
            Try again
          </button>
        </p>
      )}
    </section>
  )
}

/** In an open message: the topic it belongs to, and the way out of it. */
export function TrackedLine({ name, remove }: { name: string; remove: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
      <span>Tracked in {name}</span>
      <button
        type="button"
        className="rounded px-1 py-0.5 hover:bg-hover hover:text-foreground focus-visible:outline-2"
        onClick={remove}
      >
        Remove
      </button>
    </p>
  )
}
