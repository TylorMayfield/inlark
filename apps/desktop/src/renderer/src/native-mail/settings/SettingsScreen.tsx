import {
  WorkspaceSidebar,
  SidebarBrand,
  SidebarItem,
  SidebarFooter,
} from '../navigation/WorkspaceSidebar'
import { Button, Modal } from '@inlark/ui'
import { Tabs } from '@base-ui/react/tabs'
import {
  ArrowLeft,
  Box,
  Keyboard,
  Link2,
  List,
  Mail,
  Monitor,
  Plus,
  Terminal,
} from '@inlark/ui/icons'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AssistantSettings } from '../../AssistantSettings'
import { useCodexControls } from '../../CodexControls'
import { JiraSettings } from '../../jira/JiraSettings'
import { NotesSettings } from '../../notes/NotesSettings'
import { RaindropSettings } from '../../raindrop/RaindropSettings'
import { ZephyrSettings } from '../../zephyr/ZephyrSettings'
import { SpotifySettings } from '../../spotify/SpotifySettings'
import { WeatherSettings } from '../../weather/WeatherSettings'
import { LocalToolsSettings } from '../../local-tools/LocalToolsSettings'
import { DockerManager } from '../../docker/DockerManager'
import { EventLog } from '../../event-log/EventLog'
import { StorageSettings } from '../../storage/StorageSettings'
import { ProviderMark } from '../accounts/ProviderMark'
import type { NativeMailProvider, NativeSession } from '../contracts'
import './settings.css'
import { ReadingSettings } from './ReadingSettings'

export type SettingsSection =
  | 'accounts'
  | 'reading'
  | 'cleanup'
  | 'shortcuts'
  | 'integrations'
  | 'tools'
  | 'docker'
  | 'storage'
  | 'activity'

const sections = [
  {
    id: 'storage',
    group: 'Workspace',
    label: 'Storage',
    icon: Monitor,
    description: 'See what’s taking up space on your device.',
  },
  {
    id: 'accounts',
    group: 'General',
    label: 'Email',
    icon: Mail,
    description: '',
  },
  {
    id: 'integrations',
    group: 'Workspace',
    label: 'Integrations',
    icon: Link2,
    description: 'Choose your assistant and connect the tools behind your work.',
  },
  {
    id: 'tools',
    group: 'Workspace',
    label: 'Developer tools',
    icon: Terminal,
    description: 'Install and manage the local tools used by inlark.',
  },
  {
    id: 'docker',
    group: 'Workspace',
    label: 'Docker',
    icon: Box,
    description: 'Manage containers, images, and the space they use.',
  },
  {
    id: 'activity',
    group: 'Workspace',
    label: 'Activity log',
    icon: List,
    description: 'What inlark has been doing, and why something didn’t work.',
  },
  {
    id: 'shortcuts',
    group: 'Workspace',
    label: 'Keyboard shortcuts',
    icon: Keyboard,
    description: 'A little less clicking. A little more getting through your mail.',
  },
] as const

export function SettingsScreen({
  section,
  navigate,
  close,
  session,
  openAccounts,
  provider,
  cleanup,
  disconnect,
  disconnectDisabled,
  disconnecting,
  addAccount,
  addAccountDisabled,
  accountSetup,
  cancelAccountSetup,
  selectAccount,
  connectingAccount = false,
}: {
  section: SettingsSection
  navigate: (section: SettingsSection) => void
  close: () => void
  session: NativeSession
  /** The accounts whose mail is on screen. */
  openAccounts: readonly string[]
  provider: NativeMailProvider
  cleanup?: ReactNode
  disconnect: (accountId: string) => void
  disconnectDisabled: boolean
  disconnecting: boolean
  addAccount?: () => void
  addAccountDisabled?: boolean
  accountSetup?: ReactNode
  cancelAccountSetup?: () => void
  selectAccount?: (id: string) => void
  connectingAccount?: boolean
}) {
  const assistant = useCodexControls()
  const [dockerStatus, setDockerStatus] = useState<boolean | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const content = useRef<HTMLDivElement>(null)
  /** Kept while the question closes, so its text doesn’t change on the way out. */
  const [leaving, setLeaving] = useState<{ id: string; name: string }>()
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false)
  const showingAccountSetup = Boolean(accountSetup) && section === 'accounts'
  const emailSettings = section === 'accounts' || section === 'reading' || section === 'cleanup'
  const page = emailSettings ? 'accounts' : section
  const emailTabs = [
    { id: 'accounts', label: 'Accounts' },
    { id: 'reading', label: 'Reading' },
    ...(cleanup ? [{ id: 'cleanup', label: 'Sender cleanup' }] : []),
  ]
  const openScope = openAccounts.join()
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0
    if (!showingAccountSetup) heading.current?.focus({ preventScroll: true })
  }, [page, showingAccountSetup, openScope])
  const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
  const providerName = provider === 'gmail' ? 'Gmail' : 'JMAP'
  const open = session.accounts.filter((item) => openAccounts.includes(item.id))
  const accountName = open.length > 1 ? `${open.length} accounts` : open[0]?.name
  const current = sections.find((item) => item.id === page)
  const shortcutGroups = [
    {
      label: 'Workspace',
      items: [
        { label: 'Open settings', keys: [modifier, ','] },
        { label: 'New message', keys: [modifier, 'Shift', 'N'] },
        { label: 'Search mail', keys: [modifier, 'K'] },
        { label: `Ask ${assistant?.name ?? 'Codex'}`, keys: [modifier, 'J'] },
      ],
    },
    {
      label: 'Navigation',
      items: [
        { label: 'Next / previous message', keys: ['J', '/', 'K'] },
        { label: 'Open a focused message', keys: ['Enter'] },
        { label: 'Return from settings', keys: ['Esc'] },
      ],
    },
  ]
  return (
    <section aria-label="Settings" className="native-settings">
      <WorkspaceSidebar aria-label="Settings navigation">
        <SidebarBrand />
        <div className="native-settings-sidebar-heading">
          <h1>Settings</h1>
          <SidebarItem type="button" onClick={close} disabled={connectingAccount}>
            <ArrowLeft size={14} strokeWidth={1.65} aria-hidden />
            <span>Back to workspace</span>
            <kbd>Esc</kbd>
          </SidebarItem>
        </div>
        <nav aria-label="Settings sections" className="native-settings-navigation">
          {['General', 'Workspace'].map((group) => (
            <div className="native-settings-nav-group" key={group}>
              <p className="native-settings-group-label">{group}</p>
              {sections
                .filter((item) => item.group === group)
                .map(({ id, label, icon: Icon }) => (
                  <SidebarItem
                    key={id}
                    type="button"
                    disabled={connectingAccount}
                    aria-current={page === id ? 'page' : undefined}
                    onClick={() => navigate(id)}
                  >
                    <Icon size={16} strokeWidth={1.65} aria-hidden />
                    <span>{label}</span>
                  </SidebarItem>
                ))}
            </div>
          ))}
        </nav>
        <SidebarFooter>
          <div className="native-settings-identity">
            <span className="native-settings-identity-mark" aria-hidden>
              {((open.length === 1 && accountName?.trim()[0]) || providerName[0]).toUpperCase()}
            </span>
            <div>
              <p title={open.map(({ name }) => name).join('\n')}>{accountName}</p>
              <span>{providerName}</span>
            </div>
          </div>
        </SidebarFooter>
      </WorkspaceSidebar>
      <div ref={content} className="native-settings-content">
        <Tabs.Root
          className={`native-settings-page${emailSettings ? ' native-settings-email' : ''}`}
          value={section}
          onValueChange={(value) => {
            if (!connectingAccount && emailTabs.some((tab) => tab.id === value))
              navigate(value as SettingsSection)
          }}
        >
          <header className="native-settings-heading">
            {showingAccountSetup && (
              <button
                type="button"
                className="native-settings-back"
                disabled={connectingAccount}
                onClick={cancelAccountSetup}
              >
                <ArrowLeft size={14} aria-hidden /> Accounts
              </button>
            )}
            <h2 ref={heading} tabIndex={-1}>
              {showingAccountSetup ? 'Add an account' : current?.label}
              {section === 'docker' && (
                <span
                  role="img"
                  aria-label={
                    dockerStatus === null
                      ? 'Checking Docker status'
                      : dockerStatus
                        ? 'Docker is running'
                        : 'Docker is offline'
                  }
                  title={
                    dockerStatus === null
                      ? 'Checking Docker status'
                      : dockerStatus
                        ? 'Docker is running'
                        : 'Docker is offline'
                  }
                  className={`ml-2.5 inline-block size-2 align-middle rounded-full ${dockerStatus === null ? 'bg-faint' : dockerStatus ? 'bg-success' : 'bg-danger'}`}
                />
              )}
            </h2>
            {current?.description && <p>{current.description}</p>}
          </header>
          {emailSettings && !showingAccountSetup && (
            <Tabs.List aria-label="Email settings" activateOnFocus className="native-settings-tabs">
              {emailTabs.map(({ id, label }) => (
                <Tabs.Tab key={id} value={id} disabled={connectingAccount}>
                  {label}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          )}
          {section === 'storage' && <StorageSettings />}
          <Tabs.Panel value="accounts">
            {accountSetup || (
              <>
                <ul className="native-settings-list" aria-label="Your accounts">
                  {session.accounts.map((item) => {
                    const kind = item.provider ?? provider
                    const active = openAccounts.includes(item.id)
                    return (
                      <li key={item.id} className="native-settings-row">
                        <ProviderMark provider={kind} />
                        <div>
                          <h4>
                            {item.name}
                            {active && session.accounts.length > open.length && (
                              <span className="native-settings-current-account">Current</span>
                            )}
                          </h4>
                          <p>
                            {kind === 'gmail' ? 'Gmail' : 'JMAP'}
                            {item.isReadOnly && ' · Read-only'}
                          </p>
                        </div>
                        {active ? (
                          <Button
                            size="small"
                            variant="ghost"
                            className="native-settings-remove"
                            disabled={disconnectDisabled}
                            aria-label={`Disconnect ${item.name}`}
                            onClick={() => {
                              setLeaving(item)
                              setConfirmingDisconnect(true)
                            }}
                          >
                            {disconnecting && leaving?.id === item.id
                              ? 'Disconnecting…'
                              : 'Disconnect'}
                          </Button>
                        ) : (
                          selectAccount && (
                            <Button
                              size="small"
                              disabled={disconnectDisabled}
                              aria-label={`Switch to ${item.name}`}
                              onClick={() => selectAccount(item.id)}
                            >
                              Switch
                            </Button>
                          )
                        )}
                      </li>
                    )
                  })}
                  {addAccount && (
                    <li>
                      <button
                        type="button"
                        className="native-settings-add"
                        disabled={addAccountDisabled}
                        onClick={addAccount}
                      >
                        <span className="native-provider-mark" aria-hidden>
                          <Plus size={16} />
                        </span>
                        Add account
                      </button>
                    </li>
                  )}
                </ul>
                <Modal
                  open={confirmingDisconnect}
                  onOpenChange={setConfirmingDisconnect}
                  title={`Disconnect ${leaving?.name || 'this account'}?`}
                  description="This removes the account and its saved mail from this device. Your mail stays on the server, and you can reconnect at any time."
                >
                  <div className="flex justify-end gap-2">
                    <Button onClick={() => setConfirmingDisconnect(false)}>Cancel</Button>
                    <Button
                      variant="danger"
                      disabled={disconnectDisabled}
                      onClick={() => {
                        setConfirmingDisconnect(false)
                        if (leaving) disconnect(leaving.id)
                      }}
                    >
                      Disconnect
                    </Button>
                  </div>
                </Modal>
              </>
            )}
          </Tabs.Panel>
          <Tabs.Panel value="reading">
            <ReadingSettings />
          </Tabs.Panel>
          {cleanup && <Tabs.Panel value="cleanup">{cleanup}</Tabs.Panel>}
          {section === 'integrations' && (
            <div className="grid gap-5">
              {assistant && (
                <AssistantSettings
                  assistant={assistant.settings}
                  openTools={() => navigate('tools')}
                />
              )}
              <NotesSettings />
              <RaindropSettings />
              <JiraSettings />
              <ZephyrSettings />
              <SpotifySettings />
              <WeatherSettings />
            </div>
          )}
          {section === 'tools' && <LocalToolsSettings manageDocker={() => navigate('docker')} />}
          {section === 'docker' && (
            <DockerManager tools={() => navigate('tools')} onStatusChange={setDockerStatus} />
          )}
          {section === 'activity' && <EventLog accounts={session.accounts} />}
          {section === 'shortcuts' && (
            <div className="native-settings-shortcuts">
              {shortcutGroups.map(({ label, items }) => (
                <section key={label} aria-label={label}>
                  <h3>{label}</h3>
                  <dl>
                    {items.map(({ label, keys }) => (
                      <div key={label} className="native-settings-shortcut">
                        <dt>{label}</dt>
                        <dd aria-label={keys.join(' ')}>
                          {keys.map((key, index) =>
                            key === '/' ? (
                              <span key={index} aria-hidden>
                                /
                              </span>
                            ) : (
                              <kbd key={index} aria-hidden>
                                {key}
                              </kbd>
                            ),
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          )}
        </Tabs.Root>
      </div>
    </section>
  )
}
