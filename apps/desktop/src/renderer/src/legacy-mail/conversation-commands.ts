import type { MailAction, Message } from '@inlark/core'
import {
  Archive,
  FolderInput,
  Forward,
  Inbox,
  Mail,
  MailMinus,
  MailOpen,
  Moon,
  Reply,
  ReplyAll,
  ShieldCheck,
  ShieldX,
  Star,
  Sun,
  Trash2,
} from '@inlark/ui/icons'
import type { Command } from '../CommandPalette'
import type { UnsubscribeState } from '../Reader'
import type { ShortcutId } from '../shortcuts'
import type { ComposeKind } from './compose-draft'

export function conversationCommands({
  active,
  allMatching,
  message,
  inThread,
  selectionCount,
  colorSwitch,
  unsubscribeState,
  keys,
  unavailable,
  act,
  move,
  compose,
  toggleStar,
  unsubscribe,
}: {
  active: boolean
  allMatching: boolean
  message?: Message
  inThread: boolean
  selectionCount: number
  colorSwitch?: { dark: boolean; toggle: () => void } | null
  unsubscribeState?: UnsubscribeState
  keys: (id: ShortcutId) => string | undefined
  unavailable: (action: MailAction) => string | undefined
  act: (action: MailAction) => Promise<unknown>
  move: () => void
  compose: (message?: Message, kind?: ComposeKind) => Promise<void>
  toggleStar: () => void
  unsubscribe: () => Promise<void>
}): Command[] {
  const limited = (action: MailAction) => {
    const reason = active ? unavailable(action) : undefined
    return reason ? { disabled: true, description: reason } : {}
  }
  return active
    ? [
        {
          id: 'archive',
          label: 'Archive',
          icon: Archive,
          key: keys('archive'),
          run: () => void act('archive'),
          ...limited('archive'),
        },
        {
          id: 'trash',
          label: 'Move to trash',
          icon: Trash2,
          key: keys('trash'),
          keywords: 'delete',
          run: () => void act('trash'),
          ...limited('trash'),
        },
        {
          id: 'read',
          label: 'Mark as read',
          icon: MailOpen,
          key: keys('read'),
          run: () => void act('read'),
        },
        {
          id: 'unread',
          label: 'Mark as unread',
          icon: Mail,
          key: keys('unread'),
          run: () => void act('unread'),
        },
        {
          id: 'star',
          label: 'Star or unstar',
          icon: Star,
          key: keys('star'),
          keywords: 'flag favorite',
          run: toggleStar,
        },
        ...(!allMatching
          ? [
              {
                id: 'move',
                label: 'Move to folder…',
                icon: FolderInput,
                key: keys('move'),
                keywords: 'label file',
                run: () => move(),
                ...limited('move'),
              },
            ]
          : []),
        {
          id: 'spam',
          label: 'Mark as spam',
          icon: ShieldX,
          key: keys('spam'),
          keywords: 'junk',
          run: () => void act('spam'),
          ...limited('spam'),
        },
        {
          id: 'not-spam',
          label: 'Not spam',
          icon: ShieldCheck,
          key: keys('notSpam'),
          keywords: 'junk',
          run: () => void act('notSpam'),
          ...limited('notSpam'),
        },
        {
          id: 'restore',
          label: 'Restore to inbox',
          icon: Inbox,
          key: keys('restore'),
          keywords: 'recover unarchive',
          run: () => void act('restore'),
          ...limited('restore'),
        },
        ...(message && inThread
          ? [
              {
                id: 'reply',
                label: 'Reply',
                icon: Reply,
                key: keys('reply'),
                run: () => void compose(message),
              },
              {
                id: 'reply-all',
                label: 'Reply all',
                icon: ReplyAll,
                key: keys('replyAll'),
                run: () => void compose(message, 'replyAll'),
              },
              {
                id: 'forward',
                label: 'Forward',
                icon: Forward,
                key: keys('forward'),
                run: () => void compose(message, 'forward'),
              },
            ]
          : []),
        ...(colorSwitch && inThread
          ? [
              {
                id: 'message-colors',
                label: colorSwitch.dark ? 'Show with light background' : 'Show in dark colors',
                icon: colorSwitch.dark ? Sun : Moon,
                key: keys('messageColors'),
                keywords: 'dark mode light theme colors white background invert',
                run: colorSwitch.toggle,
              },
            ]
          : []),
        ...(unsubscribeState && unsubscribeState !== 'done'
          ? [
              {
                id: 'unsubscribe',
                label: 'Unsubscribe from mailing list',
                icon: MailMinus,
                key: keys('unsubscribe'),
                keywords: 'newsletter opt out stop',
                run: () => void unsubscribe(),
                ...(unsubscribeState === 'pending'
                  ? { disabled: true, description: 'Unsubscribing…' }
                  : {}),
              },
            ]
          : []),
      ].map((c) => ({
        ...c,
        group: inThread ? 'Conversation' : selectionCount > 1 ? 'Selection' : 'Conversation',
      }))
    : []
}
