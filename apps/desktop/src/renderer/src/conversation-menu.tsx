import type { Account, MailAction, View } from '@inlark/core'
import type { ContextMenuEntry } from '@inlark/ui'
import {
  Archive,
  Copy,
  FolderInput,
  Inbox,
  Mail,
  MailOpen,
  ShieldCheck,
  ShieldX,
  Star,
  Trash2,
} from '@inlark/ui/icons'
import { actionLimit } from './account-limits'
import { copyContextText } from './ContextMenus'
import { offersAction } from './view-actions'

export function conversationMenu({
  account,
  view,
  unread,
  starred,
  busy,
  subject,
  sender,
  onAction,
  onOpen,
  onMove,
}: {
  account?: Account
  view: View
  unread: boolean
  starred: boolean
  busy: boolean
  subject: string
  sender?: string
  onAction: (action: MailAction) => void
  onOpen?: () => void
  onMove?: () => void
}): ContextMenuEntry[] {
  const action = (
    id: MailAction,
    label: string,
    icon: React.ReactNode,
    danger = false,
  ): ContextMenuEntry => ({
    label,
    icon,
    danger,
    disabled: busy || !!actionLimit(account, id),
    onSelect: () => onAction(id),
  })
  return [
    ...(onOpen
      ? [
          { label: 'Open conversation', icon: <MailOpen size={14} />, onSelect: onOpen },
          { separator: true as const },
        ]
      : []),
    action(
      unread ? 'read' : 'unread',
      unread ? 'Mark as read' : 'Mark as unread',
      unread ? <MailOpen size={14} /> : <Mail size={14} />,
    ),
    action(starred ? 'unstar' : 'star', starred ? 'Remove star' : 'Star', <Star size={14} />),
    { separator: true },
    ...(offersAction(view, 'archive') ? [action('archive', 'Archive', <Archive size={14} />)] : []),
    ...(onMove
      ? [
          {
            label: 'Move to folder…',
            icon: <FolderInput size={14} />,
            onSelect: onMove,
            disabled: busy || !!actionLimit(account, 'move'),
          },
        ]
      : []),
    ...(offersAction(view, 'spam') ? [action('spam', 'Mark as spam', <ShieldX size={14} />)] : []),
    ...(offersAction(view, 'notSpam')
      ? [action('notSpam', 'Not spam', <ShieldCheck size={14} />)]
      : []),
    ...(offersAction(view, 'restore')
      ? [action('restore', 'Restore to inbox', <Inbox size={14} />)]
      : []),
    ...(offersAction(view, 'trash')
      ? [action('trash', 'Move to trash', <Trash2 size={14} />, true)]
      : []),
    ...(offersAction(view, 'destroy')
      ? [action('destroy', 'Delete permanently…', <Trash2 size={14} />, true)]
      : []),
    { separator: true },
    {
      label: 'Copy subject',
      icon: <Copy size={14} />,
      onSelect: () => copyContextText(subject || '(No subject)'),
    },
    ...(sender
      ? [
          {
            label: 'Copy sender address',
            icon: <Copy size={14} />,
            onSelect: () => copyContextText(sender),
          },
        ]
      : []),
  ]
}
