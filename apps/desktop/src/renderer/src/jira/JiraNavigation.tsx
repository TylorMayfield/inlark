import { Button, ContextMenuTarget, IconButton, Modal } from '@inlark/ui'
import { Eye, Unlink, PenLine, UserRound, type IconComponent } from '@inlark/ui/icons'
import { useState } from 'react'
import { SidebarItem } from '../native-mail/navigation/WorkspaceSidebar'
import type { JiraView } from './contracts'
import { isUnseen, jiraError } from './model'
import { useTickets } from './queries'
import { useJira, useJiraAccount } from './runtime'

export const jiraViews: { id: JiraView; label: string; icon: IconComponent }[] = [
  { id: 'mine', label: 'My tickets', icon: UserRound },
  { id: 'watching', label: 'Watching', icon: Eye },
  { id: 'reported', label: 'Reported by me', icon: PenLine },
]

/** The Jira part of the sidebar: the person's lists and the connected site. */
export function JiraNavigation({ disabled, close }: { disabled: boolean; close: () => void }) {
  const jira = useJira()
  const account = useJiraAccount().data
  const { tickets: mine, hasNextPage: more } = useTickets({ view: 'mine' }, !!account)
  const watching = useTickets({ view: 'watching' }, !!account).tickets
  const [leaving, setLeaving] = useState(false)
  const [problem, setProblem] = useState('')
  if (!account) return null
  const seen = jira.seenFor(account)
  const open = mine?.filter((ticket) => ticket.status.stage !== 'done').length ?? 0
  const news = watching?.filter((ticket) => isUnseen(ticket, seen)).length ?? 0
  const badge: Partial<Record<JiraView, [number, string]>> = {
    mine: [open, `${open} open`],
    watching: [news, `${news} with news`],
  }
  async function disconnect() {
    try {
      await jira.services.disconnect()
      setLeaving(false)
      jira.signedIn(null)
    } catch (cause) {
      setProblem(jiraError(cause).message)
    }
  }
  return (
    <>
      <nav aria-label="Jira navigation" className="grid gap-0.5">
        {jiraViews.map(({ id, label, icon: Icon }) => {
          const [count, description] = badge[id] ?? [0, '']
          return (
            <SidebarItem
              key={id}
              aria-current={jira.view === id && !jira.search ? 'page' : undefined}
              disabled={disabled}
              onClick={() => {
                jira.setView(id)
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
      </nav>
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
      <Modal
        open={leaving}
        onOpenChange={(next) => {
          setLeaving(next)
          setProblem('')
        }}
        title="Disconnect Jira?"
        description={`inlark forgets your sign-in for ${account.site}. You’ll need an API token to connect again. Nothing changes in Jira.`}
      >
        {problem && (
          <p role="alert" className="mb-3 text-xs text-danger">
            {problem}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setLeaving(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void disconnect()}>
            Disconnect
          </Button>
        </div>
      </Modal>
    </>
  )
}
