import { Archive, Copy, Mail, MailOpen, Paperclip, Star, Trash2 } from '@inlark/ui/icons'
import { Checkbox, IconButton, useContextMenuTrigger, type ContextMenuEntry } from '@inlark/ui'
import { copyContextText } from './ContextMenus'
import type { ReactNode } from 'react'
import type { NativeMessage } from './jmap-native'
import './native-message-row.css'

export type MessageAction = 'star' | 'read' | 'archive' | 'trash'
export type MessageRowActions = {
  busy: boolean
  isBusy?: (item: NativeMessage) => boolean
  canArchive: boolean
  canTrash: boolean
  run: (action: MessageAction, item: NativeMessage) => void
  contextMenu?: (item: NativeMessage) => ContextMenuEntry[]
}
export type MessageRowSelection = {
  checked: boolean
  active: boolean
  busy: boolean
  toggle: (range: boolean) => void
  anchor: () => void
}

export function nativeMessageMenu(
  item: NativeMessage,
  actions?: MessageRowActions,
  open?: () => void,
): ContextMenuEntry[] {
  const unread = item.keywords !== undefined && !item.keywords.$seen
  const starred = item.keywords?.$flagged === true
  const controls: { action: MessageAction; label: string; icon: React.ReactNode }[] = [
    {
      action: 'read',
      label: unread ? 'Mark as read' : 'Mark as unread',
      icon: unread ? <MailOpen size={14} /> : <Mail size={14} />,
    },
    { action: 'star', label: starred ? 'Remove star' : 'Star', icon: <Star size={14} /> },
    ...(actions?.canArchive
      ? [{ action: 'archive' as const, label: 'Archive', icon: <Archive size={14} /> }]
      : []),
    ...(actions?.canTrash
      ? [{ action: 'trash' as const, label: 'Move to trash', icon: <Trash2 size={14} /> }]
      : []),
  ]
  return [
    ...(open
      ? [
          { label: 'Open message', icon: <MailOpen size={14} />, onSelect: open },
          { separator: true as const },
        ]
      : []),
    ...(actions
      ? controls.map(({ action, label, icon }) => ({
          label,
          icon,
          disabled: actions.busy || actions.isBusy?.(item),
          danger: action === 'trash',
          onSelect: () => actions.run(action, item),
        }))
      : []),
    ...(actions ? [{ separator: true as const }] : []),
    {
      label: 'Copy subject',
      icon: <Copy size={14} />,
      onSelect: () => copyContextText(item.subject || '(No subject)'),
    },
    ...(item.from?.[0]?.email
      ? [
          {
            label: 'Copy sender address',
            icon: <Copy size={14} />,
            onSelect: () => copyContextText(item.from![0].email),
          },
        ]
      : []),
  ]
}

export const avatarColors = [
  'bg-violet-500/15 text-violet-600 dark:text-violet-300',
  'bg-blue-500/15 text-blue-600 dark:text-blue-300',
  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  'bg-orange-500/15 text-orange-700 dark:text-orange-300',
]

function dateChip(date?: string | null): string {
  if (!date) return ''
  const parsed = new Date(date)
  if (Number.isNaN(parsed.valueOf())) return ''
  return parsed.toDateString() === new Date().toDateString()
    ? parsed.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : parsed.toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
        ...(parsed.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' as const }),
      })
}

export function NativeMessageRow({
  item,
  picked,
  choose,
  actions,
  selection,
  unsubscribe,
  detail,
  note,
  answer,
  menu,
  own,
  mark,
  account,
}: {
  item: NativeMessage
  picked: boolean
  choose: () => void
  actions?: MessageRowActions
  selection?: MessageRowSelection
  unsubscribe?: ReactNode
  /** A second line in place of the preview, such as why the message is important. */
  detail?: ReactNode
  /** What the email says, in place of its preview in a row of one line. */
  note?: ReactNode
  /** A control beside the icon on the second line, such as a code to copy. */
  answer?: ReactNode
  /** The whole menu, for a row whose usual actions don't apply. */
  menu?: () => ContextMenuEntry[]
  /** The account's own address. Mail from it shows who it went to instead. */
  own?: string
  /** Picks out searched words in the sender and subject. */
  mark?: (text: string) => ReactNode
  /** Which account the mail is in, when the list mixes several. */
  account?: ReactNode
}) {
  const unread = item.keywords !== undefined && !item.keywords.$seen
  const starred = item.keywords?.$flagged === true
  const address = item.from?.[0]
  const busy = actions?.busy || actions?.isBusy?.(item)
  const mine = !!own && address?.email.trim().toLowerCase() === own.trim().toLowerCase()
  const recipients = mine ? (item.to ?? []).map(({ name, email }) => name || email) : []
  const sender = recipients.length
    ? `To ${recipients.join(', ')}`
    : address?.name || address?.email || 'Unknown sender'
  const subject = item.subject || '(No subject)'
  const contextMenu = useContextMenuTrigger(
    () => menu?.() ?? actions?.contextMenu?.(item) ?? nativeMessageMenu(item, actions, choose),
    selection?.checked ? 'Selected conversation actions' : 'Message actions',
  )
  const initials = (address?.name || address?.email.split('@')[0] || '')
    .split(/[ ._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase()
  let hue = 0
  for (const char of sender) hue = (hue + char.charCodeAt(0)) % avatarColors.length

  const controls = [
    { action: 'star', label: starred ? 'Remove star' : 'Star', Icon: Star },
    {
      action: 'read',
      label: unread ? 'Mark as read' : 'Mark as unread',
      Icon: unread ? MailOpen : Mail,
    },
    ...(actions?.canArchive ? [{ action: 'archive', label: 'Archive', Icon: Archive }] : []),
    ...(actions?.canTrash ? [{ action: 'trash', label: 'Move to trash', Icon: Trash2 }] : []),
  ] as const

  const threadCount = (item.threadSize ?? 0) > 1 && (
    <span
      className="native-mail-count shrink-0 rounded bg-raised px-1.5 text-[10px] tabular-nums text-muted"
      aria-label={`${item.threadSize} messages in this conversation`}
    >
      {item.threadSize}
    </span>
  )

  return (
    <li
      {...contextMenu}
      data-mail-motion={item.id}
      className={
        'native-mail-row relative flex items-center border-b border-border/60 even:bg-raised/15 last:border-b-0 hover:bg-hover ' +
        (picked || selection?.checked ? 'bg-selected ring-1 ring-inset ring-primary/25' : '')
      }
      data-selected={selection?.checked || undefined}
      data-selecting={selection?.active || undefined}
    >
      {selection && (
        <span className="native-mail-check grid min-h-[39px] w-10 shrink-0 place-items-center pl-2">
          <Checkbox
            aria-label={`Select ${subject}`}
            checked={selection.checked}
            disabled={selection.busy}
            onCheckedChange={(_, event) => selection.toggle(!!(event as MouseEvent).shiftKey)}
          />
        </span>
      )}
      <button
        type="button"
        onClick={(event) => {
          if (
            selection &&
            (event.shiftKey ||
              event.metaKey ||
              event.ctrlKey ||
              (selection.active && event.detail !== 0))
          ) {
            if (!selection.busy) selection.toggle(event.shiftKey)
          } else {
            choose()
            selection?.anchor()
          }
        }}
        data-mail-row={item.id}
        aria-pressed={picked}
        title={subject}
        className={`native-mail-open grid min-w-0 flex-1 ${detail ? 'native-mail-open-detailed' : 'min-h-[39px] grid-cols-[7px_20px_clamp(54px,11cqw,105px)_minmax(0,1fr)_auto]'} items-center gap-2.5 py-1 pr-4 text-left text-[12px] focus-visible:outline-2 focus-visible:-outline-offset-2 ${selection ? 'pl-0' : 'pl-4'}`}
      >
        <span className="native-mail-unread grid place-items-center">
          {unread && (
            <span className="size-1.5 rounded-full bg-primary" role="img" aria-label="Unread" />
          )}
        </span>
        {detail ? (
          <span className="native-mail-lines grid min-w-0 gap-0.5">
            <span className="native-mail-title flex min-w-0 items-baseline gap-2.5">
              <span
                className={`native-mail-sender max-w-[45%] shrink-0 truncate ${unread ? 'font-semibold text-strong' : 'text-foreground'}`}
              >
                {mark ? mark(sender) : sender}
              </span>
              <span
                className={`native-mail-subject min-w-0 truncate ${unread ? 'text-strong' : 'text-foreground'}`}
              >
                {mark ? mark(subject) : subject}
              </span>
              {threadCount}
            </span>
            <span className="native-mail-reason flex min-w-0 gap-2.5">{detail}</span>
          </span>
        ) : (
          <>
            <span
              aria-hidden
              className={
                'native-mail-avatar grid size-5 place-items-center rounded-md text-[8px] font-semibold ring-1 ring-inset ring-white/5 ' +
                avatarColors[hue]
              }
            >
              {initials || '?'}
            </span>
            <span
              className={`native-mail-sender truncate ${unread ? 'font-semibold text-strong' : 'text-foreground'}`}
            >
              {sender}
            </span>
            <span className="native-mail-subject flex min-w-0 items-baseline gap-2 overflow-hidden whitespace-nowrap">
              <span
                className={`max-w-[70%] min-w-0 shrink-0 truncate ${unread ? 'font-semibold text-strong' : 'text-foreground'}`}
              >
                {subject}
              </span>
              {threadCount}
              {(note || item.preview) && (
                <span className="min-w-0 truncate text-muted">{note || item.preview}</span>
              )}
            </span>
          </>
        )}
        <span className="native-mail-meta flex shrink-0 items-center justify-end gap-2 text-[10px] tabular-nums text-muted">
          {account}
          {item.hasAttachment && <Paperclip size={12} aria-label="Has attachments" />}
          <span className="native-mail-date min-w-12 shrink-0 text-right">
            {dateChip(item.receivedAt)}
          </span>
          <span className="native-mail-star grid size-3 shrink-0 place-items-center">
            {starred && <Star size={12} className="fill-current text-star" aria-label="Starred" />}
          </span>
        </span>
      </button>
      {answer}
      {actions && (
        <div
          className="native-mail-actions absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-md border border-border-strong bg-raised p-0.5 shadow-sm"
          role="group"
          aria-label={`Actions for ${subject}`}
        >
          {unsubscribe}
          {controls.map(({ action, label, Icon }) => (
            <IconButton
              key={action}
              label={label}
              tooltipDelay={600}
              aria-pressed={action === 'star' ? starred : undefined}
              data-mail-action={action}
              aria-disabled={busy || undefined}
              className={
                'grid size-7 min-h-7 place-items-center rounded p-0 text-muted hover:bg-hover hover:text-strong focus-visible:outline-2 aria-disabled:cursor-wait aria-disabled:opacity-40 ' +
                (action === 'star' && starred ? 'text-star ' : '') +
                (action === 'trash' ? 'hover:text-danger' : '')
              }
              onClick={() => {
                if (!busy) actions.run(action as MessageAction, item)
              }}
            >
              <Icon
                size={14}
                className={action === 'star' && starred ? 'fill-current' : ''}
                aria-hidden
              />
            </IconButton>
          ))}
        </div>
      )}
    </li>
  )
}
