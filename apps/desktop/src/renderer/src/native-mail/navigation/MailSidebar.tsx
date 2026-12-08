import { WorkspaceSidebar, SidebarItem, SidebarFooter } from './WorkspaceSidebar'
import { ContextMenuTarget, Select } from '@inlark/ui'
import {
  Archive,
  Calendar,
  ChevronDown,
  FileText,
  Folder,
  Home as HomeIcon,
  Inbox,
  MailMinus,
  Plus,
  RefreshCw,
  Send,
  SettingsIcon,
  ShieldX,
  SquarePen,
  Star,
  Trash2,
  UserRound,
  type IconComponent,
} from '@inlark/ui/icons'
import { useEffect, useState, type RefObject } from 'react'
import { copyContextText } from '../../ContextMenus'
import { CodexSidebarControl } from '../../CodexControls'
import { LoadingState } from '../../LoadingStates'
import type { NativeFolder, NativeMailProvider, NativeSession } from '../contracts'
import { muted } from '../controls'
import type { CachedRemoteResult } from '../queries'
import type { MailPanel } from './navigation-state'
import { ModuleRail } from './ModuleRail'
import { activeWorkspaceModule, type WorkspaceModule } from './workspace-modules'
import { CodeSidebar, type CodeLocation } from '../../CodeProjects'
import type { CodeHomeView } from '../../CodeLanding'
import type { Project } from '../../Projects'
import { TasksSidebar } from '../../tasks/TasksSidebar'
import type { TaskFilter, WorkspaceTask } from '../../tasks/model'

const roleIcons = new Map<string, IconComponent>([
  ['inbox', Inbox],
  ['sent', Send],
  ['drafts', FileText],
  ['archive', Archive],
  ['junk', ShieldX],
  ['trash', Trash2],
  ['flagged', Star],
  ['starred', Star],
  ['important', Star],
])

export function MailSidebar({
  session,
  provider,
  view,
  folderResult,
  actions,
  canCompose,
  disabled,
  disconnectDisabled,
  refreshDisabled,
  hasDraft,
  settingsTrigger,
  collapsed,
  toggleCollapsed,
  code,
  tasks,
}: {
  session: NativeSession
  provider: NativeMailProvider
  view: {
    accountId: string
    folderId: string
    homeActive: boolean
    panel: MailPanel | null
    calendarOpen?: boolean
  }
  folderResult: CachedRemoteResult<NativeFolder[]>
  actions: {
    mail: () => void
    compose: () => void
    folder: (id: string, home?: boolean) => void
    panel: (panel: MailPanel) => void
    account: (id: string) => void
    calendar: () => void
    settings: () => void
    refresh: () => void
    disconnect: () => void
    addAccount?: () => void
  }
  canCompose: boolean
  disabled: boolean
  disconnectDisabled: boolean
  refreshDisabled: boolean
  hasDraft: boolean
  collapsed: boolean
  toggleCollapsed: () => void
  code: {
    projects: Project[]
    active: CodeLocation | null
    select: (location: CodeLocation | null) => void
    manage: () => void
    loading: boolean
    error: boolean
    retry: () => void
    landingView?: CodeHomeView
    changeView: (view: CodeHomeView) => void
  }
  settingsTrigger: RefObject<HTMLButtonElement | null>
  tasks: { items: WorkspaceTask[]; filter: TaskFilter; select: (filter: TaskFilter) => void }
}) {
  const { accountId, folderId, panel, calendarOpen = false } = view
  const module = activeWorkspaceModule(panel, calendarOpen)
  const homeActive = module === 'mail' && view.homeActive
  function selectModule(next: WorkspaceModule) {
    if (next === module) {
      if (collapsed) toggleCollapsed()
      return
    }
    if (next === 'mail') actions.mail()
    else if (next === 'calendar') actions.calendar()
    else openPanel(next)
  }
  const {
    compose: startCompose,
    folder: switchFolder,
    panel: openPanel,
    account: switchAccount,
    calendar: openCalendar,
    settings: openSettings,
    disconnect,
  } = actions
  const account = session.accounts.find((item) => item.id === accountId)
  const folders = folderResult.value ?? []
  const inboxFolder = folders.find((item) => item.role === 'inbox')
  const activeFolder = folders.find((item) => item.id === folderId)
  const showOutbox = !calendarOpen && panel === 'scheduled',
    showFollowUps = !calendarOpen && panel === 'follow-ups',
    showProjects = !calendarOpen && panel === 'projects',
    showContacts = !calendarOpen && panel === 'contacts',
    showDrafts = !calendarOpen && panel === 'drafts'
  const [labelsExpanded, setLabelsExpanded] = useState(() => {
    try {
      return localStorage.getItem('sidebar-labels-expanded') !== 'false'
    } catch {
      return true
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('sidebar-labels-expanded', String(labelsExpanded))
    } catch {
      // Keep the toggle usable when local preferences cannot be saved.
    }
  }, [labelsExpanded])
  const folderSections: [string, NativeFolder[]][] = [
    [
      'Mailboxes',
      folders
        .filter((folder) => folder.role)
        .sort((a, b) => {
          const standard = [
            'inbox',
            'starred',
            'flagged',
            'sent',
            'drafts',
            'archive',
            'junk',
            'trash',
          ]
          const rank = (role: string | null) => {
            const index = standard.indexOf(role || '')
            return index === -1 ? standard.length : index
          }
          return rank(a.role) - rank(b.role)
        }),
    ],
    ['Labels', folders.filter((folder) => !folder.role)],
  ]
  const draftsActive =
    !calendarOpen &&
    (showDrafts ||
      (activeFolder?.role === 'drafts' &&
        !showOutbox &&
        !showFollowUps &&
        !showContacts &&
        !showProjects))
  const draftShortcut = provider === 'gmail' && (
    <SidebarItem
      type="button"
      aria-label="Drafts"
      aria-current={draftsActive ? 'page' : undefined}
      disabled={disabled}
      onClick={() => openPanel('drafts')}
    >
      <FileText size={16} strokeWidth={1.65} className="shrink-0" aria-hidden /> Drafts
      {hasDraft && (
        <span
          className="ml-auto rounded-full bg-raised px-1.5 text-[11px]"
          title="1 draft on this device"
        >
          1
        </span>
      )}
    </SidebarItem>
  )

  return (
    <div className="flex min-h-0 min-w-0">
      <ModuleRail
        active={module}
        gmail={provider === 'gmail'}
        disabled={disabled}
        collapsed={collapsed}
        select={selectModule}
        toggle={toggleCollapsed}
        settings={openSettings}
        settingsTrigger={settingsTrigger}
      />
      <WorkspaceSidebar
        id="workspace-context-sidebar"
        aria-label={`${module === 'mail' ? 'Mail accounts and folders' : module + ' navigation'}`}
        hidden={collapsed}
        className={collapsed ? 'hidden' : 'flex-1'}
      >
        <div className="mb-2 flex h-11 shrink-0 items-center justify-between px-2">
          <h1 className="text-sm font-semibold text-strong">
            {module === 'mail'
              ? 'Mail'
              : module === 'code'
                ? 'Code'
                : module === 'tasks'
                  ? 'Tasks'
                  : module === 'calendar'
                    ? 'Calendar'
                    : 'Contacts'}
          </h1>
          {module === 'mail' && (
            <button
              className="rounded-md p-1.5 text-muted hover:bg-hover focus-visible:outline-2"
              type="button"
              aria-label="Compose"
              title="Compose · Ctrl/⌘ + Shift + N"
              onClick={() => {
                startCompose()
              }}
              disabled={!canCompose}
            >
              <SquarePen size={17} aria-hidden />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-3">
          {module === 'code' ? (
            <CodeSidebar {...code} disabled={disabled} />
          ) : module === 'tasks' ? (
            <TasksSidebar
              tasks={tasks.items}
              filter={tasks.filter}
              select={tasks.select}
              disabled={disabled}
            />
          ) : module === 'calendar' ? (
            <nav aria-label="Calendar navigation" className="grid gap-1">
              <SidebarItem aria-current="page" disabled={disabled} onClick={openCalendar}>
                <Calendar size={16} aria-hidden /> Calendar
              </SidebarItem>
            </nav>
          ) : module === 'contacts' ? (
            <nav aria-label="Contacts navigation" className="grid gap-1">
              <SidebarItem
                aria-current="page"
                disabled={disabled}
                onClick={() => openPanel('contacts')}
              >
                <UserRound size={16} aria-hidden /> All contacts
              </SidebarItem>
            </nav>
          ) : (
            <>
              <nav className="grid gap-0.5" aria-label="Folders">
                <SidebarItem
                  type="button"
                  aria-current={homeActive ? 'page' : undefined}
                  disabled={disabled}
                  onClick={() => {
                    switchFolder(inboxFolder?.id ?? '', true)
                  }}
                >
                  <HomeIcon size={16} strokeWidth={1.65} aria-hidden /> Home
                </SidebarItem>
                {folderSections.map(([heading, items]) => {
                  if (!items.length && !(heading === 'Mailboxes' && draftShortcut)) return null
                  const expanded = heading !== 'Labels' || labelsExpanded
                  return (
                    <div key={heading} className="mb-3 grid gap-0.5">
                      {heading === 'Labels' && (
                        <h2 className="mb-1">
                          <button
                            type="button"
                            className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[10px] font-medium text-faint hover:bg-hover hover:text-foreground focus-visible:outline-2"
                            aria-expanded={labelsExpanded}
                            aria-controls="sidebar-labels"
                            title={labelsExpanded ? 'Hide labels' : 'Show labels'}
                            onClick={() => setLabelsExpanded((open) => !open)}
                          >
                            <span>{heading}</span>
                            <ChevronDown
                              size={12}
                              className={`shrink-0 transition-transform duration-150 motion-reduce:transition-none ${labelsExpanded ? '' : '-rotate-90'}`}
                              aria-hidden
                            />
                          </button>
                        </h2>
                      )}
                      <div
                        id={heading === 'Labels' ? 'sidebar-labels' : undefined}
                        className={expanded ? 'grid gap-0.5' : 'hidden'}
                        hidden={!expanded}
                      >
                        {items
                          .filter((item) => provider !== 'gmail' || item.role !== 'drafts')
                          .map((item) => {
                            const Icon = roleIcons.get(item.role ?? '') ?? Folder
                            const active =
                              !calendarOpen &&
                              !homeActive &&
                              !showContacts &&
                              !showDrafts &&
                              !showProjects &&
                              (showOutbox || showFollowUps
                                ? item.role === 'inbox'
                                : item.id === folderId)
                            return (
                              <ContextMenuTarget
                                key={item.id}
                                label="Mailbox actions"
                                items={[
                                  {
                                    label: 'Open mailbox',
                                    icon: <Icon size={14} />,
                                    disabled: disabled,
                                    onSelect: () => switchFolder(item.id),
                                  },
                                  {
                                    label: 'Refresh mailbox',
                                    icon: <RefreshCw size={14} />,
                                    disabled: disabled,
                                    onSelect: () => {
                                      switchFolder(item.id)
                                      actions.refresh()
                                    },
                                  },
                                  {
                                    label: 'Copy mailbox name',
                                    onSelect: () => copyContextText(item.name),
                                  },
                                ]}
                              >
                                <SidebarItem
                                  key={item.id}
                                  aria-current={active ? 'page' : undefined}
                                  type="button"
                                  disabled={disabled}
                                  onClick={() => switchFolder(item.id)}
                                  title={item.name}
                                >
                                  <Icon
                                    size={16}
                                    strokeWidth={1.65}
                                    className="shrink-0"
                                    aria-hidden
                                  />
                                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                                  {item.unreadEmails > 0 && (
                                    <span
                                      className="rounded-full bg-raised px-1.5 text-[11px] tabular-nums"
                                      aria-label={`${item.unreadEmails} unread`}
                                    >
                                      {item.unreadEmails}
                                    </span>
                                  )}
                                </SidebarItem>
                              </ContextMenuTarget>
                            )
                          })}
                        {heading === 'Mailboxes' && draftShortcut}
                      </div>
                    </div>
                  )
                })}
                {provider === 'gmail' && (
                  <SidebarItem
                    type="button"
                    aria-current={showProjects ? 'page' : undefined}
                    disabled={disabled}
                    onClick={() => openPanel('projects')}
                  >
                    <Folder size={16} className="shrink-0" aria-hidden /> Projects
                  </SidebarItem>
                )}
                {!folderResult.value && !folderResult.error && (
                  <LoadingState label="Loading folders" className="px-2 py-2">
                    <div className="grid gap-5">
                      {[70, 54, 65].map((width) => (
                        <i key={width} className="loading-line" style={{ width: `${width}%` }} />
                      ))}
                    </div>
                  </LoadingState>
                )}
                {!folders.length && (folderResult.value || folderResult.error) && (
                  <p className={muted}>
                    {folderResult.error ? 'Could not load folders. Try Refresh.' : 'No folders.'}
                  </p>
                )}
              </nav>
            </>
          )}
          {module !== 'tasks' && (
            <ContextMenuTarget
              label="Account actions"
              items={[
                {
                  label: 'Copy account name',
                  onSelect: () => copyContextText(account?.name ?? ''),
                },
                {
                  label: 'Refresh mail',
                  icon: <RefreshCw size={14} />,
                  disabled: refreshDisabled,
                  onSelect: () => actions.refresh(),
                },
                { separator: true },
                {
                  label: 'Disconnect account',
                  icon: <MailMinus size={14} />,
                  danger: true,
                  disabled: disconnectDisabled,
                  onSelect: () => disconnect(),
                },
              ]}
            >
              <div className="mt-4 grid gap-1.5 px-2 pt-1">
                <div className="flex items-center justify-between">
                  <h2 className="text-[10px] font-medium text-faint">Accounts</h2>
                  {actions.addAccount && (
                    <button
                      type="button"
                      className="rounded p-1 text-muted hover:bg-hover hover:text-strong focus-visible:outline-2 disabled:opacity-40"
                      aria-label="Add email account"
                      title="Add email account"
                      disabled={disabled || disconnectDisabled}
                      onClick={actions.addAccount}
                    >
                      <Plus size={13} aria-hidden />
                    </button>
                  )}
                </div>
                <div className="flex min-w-0 items-center gap-2 py-1">
                  <span
                    aria-hidden
                    className="size-3.5 shrink-0 rounded-full bg-gradient-to-br from-sky-300 via-indigo-400 to-violet-600 shadow-sm"
                  />
                  {session.accounts.length > 1 ? (
                    <label className="min-w-0 flex-1">
                      <span className="sr-only">Account</span>
                      <Select
                        aria-label="Account"
                        className="h-8 border-transparent bg-sidebar px-1.5 text-xs"
                        value={accountId}
                        disabled={disabled}
                        onValueChange={switchAccount}
                        options={session.accounts.map((a) => ({ value: a.id, label: a.name }))}
                      />
                    </label>
                  ) : (
                    <span className="truncate text-xs text-foreground" title={account?.name}>
                      {account?.name || 'Account'}
                    </span>
                  )}
                </div>
                {account?.isReadOnly && <p className="text-[10px] text-muted">Read-only</p>}
              </div>
            </ContextMenuTarget>
          )}
        </div>
        <SidebarFooter>
          <CodexSidebarControl disabled={disabled} />
          <SidebarItem
            ref={collapsed ? undefined : settingsTrigger}
            type="button"
            aria-label="Settings"
            title="Settings · Ctrl/⌘ + ,"
            disabled={disabled}
            onClick={() => openSettings()}
          >
            <SettingsIcon size={16} aria-hidden />
            <span className="flex-1">Settings</span>
          </SidebarItem>
        </SidebarFooter>
      </WorkspaceSidebar>
    </div>
  )
}
