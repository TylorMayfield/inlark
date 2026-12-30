import { ContextMenuTarget, IconButton } from '@inlark/ui'
import {
  Eye,
  Kanban,
  Package,
  PenLine,
  Star,
  Unlink,
  UserRound,
  Users,
  type IconComponent,
} from '@inlark/ui/icons'
import { useState } from 'react'
import { SidebarItem } from '../native-mail/navigation/WorkspaceSidebar'
import type { JiraPlace, JiraView } from './contracts'
import { JiraDisconnect } from './JiraDisconnect'
import { isUnseen, samePlace } from './model'
import { useTickets } from './queries'
import { useJira, useJiraAccount } from './runtime'

export const jiraViews: { id: JiraView; label: string; icon: IconComponent }[] = [
  { id: 'mine', label: 'My tickets', icon: UserRound },
  { id: 'watching', label: 'Watching', icon: Eye },
  { id: 'reported', label: 'Reported by me', icon: PenLine },
]

const directories: { kind: JiraPlace['kind']; label: string; icon: IconComponent }[] = [
  { kind: 'board', label: 'Boards', icon: Kanban },
  { kind: 'team', label: 'Teams', icon: Users },
  { kind: 'release', label: 'Releases', icon: Package },
]

/** The Jira part of the sidebar: the person's lists, boards, teams and releases, and the connected site. */
export function JiraNavigation({ disabled, close }: { disabled: boolean; close: () => void }) {
  const jira = useJira()
  const account = useJiraAccount().data
  const { tickets: mine, hasNextPage: more } = useTickets({ view: 'mine' }, !!account)
  const watching = useTickets({ view: 'watching' }, !!account).tickets
  const [leaving, setLeaving] = useState(false)
  if (!account) return null
  const seen = jira.seenFor(account)
  const places = jira.placesFor(account)
  const isStarred = places.starred.some((place) => samePlace(place, places.open))
  const go = (place: JiraPlace) => {
    jira.setPlace(account, place)
    close()
  }
  const open = mine?.filter((ticket) => ticket.status.stage !== 'done').length ?? 0
  const news = watching?.filter((ticket) => isUnseen(ticket, seen)).length ?? 0
  const badge: Partial<Record<JiraView, [number, string]>> = {
    mine: [open, `${open} open`],
    watching: [news, `${news} with news`],
  }
  return (
    <>
      <nav aria-label="Jira navigation" className="grid gap-0.5">
        {jiraViews.map(({ id, label, icon: Icon }) => {
          const [count, description] = badge[id] ?? [0, '']
          return (
            <SidebarItem
              key={id}
              aria-current={jira.view === id && !places.open && !jira.search ? 'page' : undefined}
              disabled={disabled}
              onClick={() => {
                jira.setView(account, id)
                close()
              }}
            >
              <Icon size={16} strokeWidth={1.65} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {count > 0 && (
                <span
                  className={`rounded-full px-1.5 text-[11px] tabular-nums ${id === 'watching' ? 'bg-primary/15 text-primary' : 'bg-raised'}`}
                  aria-label={description}
                  title={description}
                >
                  {count}
                  {id === 'mine' && more && '+'}
                </span>
              )}
            </SidebarItem>
          )
        })}
        {directories.map(({ kind, label, icon: Icon }) => (
          <SidebarItem
            key={kind}
            // An open board that isn't listed below still shows where it came from.
            aria-current={
              places.open?.kind === kind && !isStarred && !jira.search ? 'page' : undefined
            }
            disabled={disabled}
            onClick={() => go({ kind, name: label })}
          >
            <Icon size={16} strokeWidth={1.65} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{label}</span>
          </SidebarItem>
        ))}
      </nav>
      {places.starred.length > 0 && (
        <nav
          aria-label="Starred boards, teams and releases"
          className="mt-4 grid grid-cols-1 gap-0.5"
        >
          <h2 className="px-2 pb-1 text-[10px] font-medium text-faint">Starred</h2>
          {places.starred.map((place) => {
            const Icon = directories.find(({ kind }) => kind === place.kind)!.icon
            return (
              <ContextMenuTarget
                key={place.kind + place.id}
                label={`${place.name} actions`}
                items={[
                  {
                    label: 'Remove from sidebar',
                    icon: <Star size={14} />,
                    onSelect: () => jira.star(account, place),
                  },
                ]}
              >
                <SidebarItem
                  aria-current={samePlace(place, places.open) && !jira.search ? 'page' : undefined}
                  disabled={disabled}
                  title={place.name}
                  onClick={() => go(place)}
                >
                  <Icon size={16} strokeWidth={1.65} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{place.name}</span>
                </SidebarItem>
              </ContextMenuTarget>
            )
          })}
        </nav>
      )}
      <div className="mt-4 grid gap-1.5 px-2 pt-1">
        <h2 className="text-[10px] font-medium text-faint">Connected to</h2>
        <ContextMenuTarget
          label="Jira actions"
          items={[
            {
              label: 'Disconnect Jira…',
              icon: <Unlink size={14} />,
              danger: true,
              onSelect: () => setLeaving(true),
            },
          ]}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={account.site}>
              {account.site}
            </span>
            <IconButton label="Disconnect Jira" onClick={() => setLeaving(true)}>
              <Unlink size={14} aria-hidden />
            </IconButton>
          </div>
        </ContextMenuTarget>
      </div>
      <JiraDisconnect account={account} open={leaving} onOpenChange={setLeaving} />
    </>
  )
}
