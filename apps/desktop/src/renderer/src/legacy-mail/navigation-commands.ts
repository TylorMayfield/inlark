import type { Account, Mailbox } from '@inlark/core'
import type { IconComponent } from '@inlark/ui/icons'
import { Folder, FolderPlus, Home as HomeIcon, Inbox, Mail } from '@inlark/ui/icons'
import type { Command } from '../CommandPalette'
import type { ShortcutId } from '../shortcuts'

export function navigationCommands({
  destinations,
  accounts,
  account,
  mailboxes,
  keys,
  go,
  createFolder,
}: {
  destinations: { id: string; title: string; icon: IconComponent; shortcut?: ShortcutId }[]
  accounts: Account[]
  account?: Account
  mailboxes: Mailbox[]
  keys: (id: ShortcutId) => string | undefined
  go: (location: { view?: string; account?: string; folder?: string }) => void
  createFolder: () => void
}): Command[] {
  return [
    ...destinations.map((v) => ({
      id: 'view-' + v.id,
      group: 'Go to',
      label: v.title,
      icon: v.icon,
      key: v.shortcut && keys(v.shortcut),
      keywords: 'go open view ' + (v.id === 'junk' ? 'junk' : ''),
      run: () => go({ view: v.id }),
    })),
    {
      id: 'view-home',
      group: 'Go to',
      label: 'Home',
      icon: HomeIcon,
      keywords: 'overview important insights recommendations',
      run: () => go({ view: 'home' }),
    },
    {
      id: 'view-all',
      group: 'Go to',
      label: 'All mail',
      icon: Mail,
      key: keys('goAll'),
      keywords: 'go open view',
      run: () => go({ view: 'all' }),
    },
    ...(accounts.length > 1
      ? [
          {
            id: 'account-all',
            group: 'Accounts',
            label: 'All accounts',
            icon: Inbox,
            keywords: 'unified switch account',
            checked: !account,
            run: () => go({ view: 'inbox' }),
          },
          ...accounts.map((a) => ({
            id: 'account-' + a.id,
            group: 'Accounts',
            label: a.name,
            icon: Inbox,
            account: a,
            keywords: a.email + ' switch account',
            checked: account?.id === a.id,
            run: () => go({ view: 'inbox', account: a.id }),
          })),
        ]
      : []),
    ...mailboxes
      .filter((b) => !b.role)
      .map((b) => ({
        id: 'folder-' + b.id,
        group: 'Folders',
        label: b.name,
        icon: Folder,
        keywords: 'folder open go',
        run: () => go({ view: 'all', account: b.accountId, folder: b.id }),
      })),
    {
      id: 'folder-new',
      group: 'Folders',
      label: 'Create a folder…',
      icon: FolderPlus,
      key: keys('createFolder'),
      keywords: 'new folder',
      run: createFolder,
      disabled: !accounts.length,
    },
  ]
}
