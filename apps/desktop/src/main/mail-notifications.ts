import type { Account, AppEvent, Conversation, Mailbox, Message, Settings } from '@inlark/core'
import { Notification } from 'electron'

/** Desktop notification/badge adapter, independent of connection and submission orchestration. */
export class MailNotifications {
  private unreadCounts = new Map<string, number>()
  private notificationBaseline = new Map<string, string>()
  constructor(
    private ports: {
      settings: () => Pick<Settings, 'notifications'>
      emit: (event: AppEvent) => void
      log: (event: string) => void
    },
  ) {}
  unread(accountId: string, mailboxes: Mailbox[]) {
    this.unreadCounts.set(
      accountId,
      mailboxes
        .filter((box) => box.role === 'inbox')
        .reduce((sum, box) => sum + box.unreadEmails, 0),
    )
    this.emitUnread()
  }
  emitUnread() {
    this.ports.emit({
      type: 'unread',
      count: [...this.unreadCounts.values()].reduce((sum, count) => sum + count, 0),
    })
  }
  forgetAccounts(accountIds: Set<string>) {
    for (const id of accountIds) {
      this.notificationBaseline.delete(id)
      this.unreadCounts.delete(id)
    }
  }
  auth(account: Account, message: Message, title: string, body: string) {
    if (!Notification.isSupported()) return
    try {
      const notification = new Notification({ title, body, silent: false })
      notification.on('click', () =>
        this.ports.emit({ type: 'open', accountId: account.id, threadId: message.threadId }),
      )
      // Notification errors must not change the account's connection status or log secrets.
      notification.on('failed', () => this.ports.log('auth-notification-failed'))
      notification.show()
    } catch {
      this.ports.log('auth-notification-failed')
    }
  }
  incoming(account: Account, items: Conversation[], copiedThread?: string) {
    const current = items[0]?.receivedAt || new Date().toISOString(),
      previous = this.notificationBaseline.get(account.id)
    const newItems = previous
      ? items.filter((c) => c.receivedAt > previous && c.unread && c.id !== copiedThread)
      : []
    this.notificationBaseline.set(account.id, previous && previous > current ? previous : current)
    if (
      previous &&
      newItems.length &&
      this.ports.settings().notifications &&
      Notification.isSupported()
    ) {
      const notification = new Notification({
        title:
          newItems.length === 1
            ? newItems[0].from[0]?.name || 'New email'
            : newItems.length + ' new conversations',
        body: newItems.length === 1 ? newItems[0].subject : account.name,
        silent: false,
      })
      notification.on('click', () =>
        this.ports.emit({ type: 'open', accountId: account.id, threadId: newItems[0].id }),
      )
      notification.show()
    }
  }
}
