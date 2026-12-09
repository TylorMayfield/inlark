import {
  WorkspaceSidebar,
  SidebarBrand,
  SidebarItem,
  SidebarFooter,
} from '../navigation/WorkspaceSidebar'
import { Button } from '@inlark/ui'
import { Tabs } from '@base-ui/react/tabs'
import {
  ArrowLeft,
  Box,
  Keyboard,
  Link2,
  Mail,
  MailMinus,
  Monitor,
  Plus,
  Terminal,
} from '@inlark/ui/icons'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AssistantSettings } from '../../AssistantSettings'
import { useCodexControls } from '../../CodexControls'
import { LocalToolsSettings } from '../../local-tools/LocalToolsSettings'
import { DockerManager } from '../../docker/DockerManager'
import { RepositorySettings } from '../../repositories/RepositorySettings'
import { AppStoreSettings } from '../../appstore/AppStoreSettings'
import { RevenueCatSettings } from '../../revenuecat/RevenueCatSettings'
import { StorageSettings } from '../../storage/StorageSettings'
import type { NativeMailProvider, NativeSession } from '../contracts'
import './settings.css'
import { ReadingSettings } from './ReadingSettings'

export type SettingsSection =
  'accounts' | 'reading' | 'cleanup' | 'shortcuts' | 'integrations' | 'tools' | 'docker' | 'storage'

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
    description: 'Manage your accounts and how you read and organize mail.',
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
  accountId,
  provider,
  cleanup,
  disconnect,
  disconnectDisabled,
  disconnecting,
  addAccount,
  addAccountDisabled,
  accountSetup,
  selectAccount,
  connectingAccount = false,
}: {
  section: SettingsSection
  navigate: (section: SettingsSection) => void
  close: () => void
  session: NativeSession
  accountId: string
  provider: NativeMailProvider
  cleanup?: ReactNode
  disconnect: () => void
  disconnectDisabled: boolean
  disconnecting: boolean
  addAccount?: () => void
  addAccountDisabled?: boolean
  accountSetup?: ReactNode
  selectAccount?: (id: string) => void
  connectingAccount?: boolean
}) {
  const assistant = useCodexControls()
  const [dockerStatus, setDockerStatus] = useState<boolean | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const accountsHeading = useId()
  const showingAccountSetup = Boolean(accountSetup)
  const emailSettings = section === 'accounts' || section === 'reading' || section === 'cleanup'
  const page = emailSettings ? 'accounts' : section
  const emailTabs = [
    { id: 'accounts', label: 'Accounts' },
    { id: 'reading', label: 'Reading' },
    ...(cleanup ? [{ id: 'cleanup', label: 'Sender cleanup' }] : []),
  ]
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0
    if (!showingAccountSetup) heading.current?.focus({ preventScroll: true })
  }, [page, showingAccountSetup, accountId])
  const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
  const providerName = provider === 'gmail' ? 'Gmail' : 'JMAP'
  const account = session.accounts.find((item) => item.id === accountId)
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
              {(account?.name.trim()[0] || providerName[0]).toUpperCase()}
            </span>
            <div>
              <p title={account?.name}>{account?.name}</p>
              <span>{providerName}</span>
            </div>
          </div>
        </SidebarFooter>
      </WorkspaceSidebar>
      <div ref={content} className="native-settings-content">
        <Tabs.Root
          className="native-settings-page"
          value={section}
          onValueChange={(value) => {
            if (!connectingAccount && emailTabs.some((tab) => tab.id === value))
              navigate(value as SettingsSection)
          }}
        >
          <header className="native-settings-heading">
            <h2 ref={heading} tabIndex={-1}>
              {current?.label}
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
            <p>{current?.description}</p>
          </header>
          {emailSettings && (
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
                <section
                  aria-labelledby={accountsHeading}
                  className="native-settings-account-section"
                >
                  <div className="native-settings-section-title">
                    <h3 id={accountsHeading}>Your accounts</h3>
                    <span>
                      {session.accounts.length}{' '}
                      {session.accounts.length === 1 ? 'account' : 'accounts'}
                    </span>
                    {addAccount && (
                      <Button size="small" disabled={addAccountDisabled} onClick={addAccount}>
                        <Plus size={14} aria-hidden /> Add account
                      </Button>
                    )}
                  </div>
                  <ul className="native-settings-accounts">
                    {session.accounts.map((item) => (
                      <li key={item.id} className="native-settings-account">
                        <span className="native-settings-account-icon" aria-hidden>
                          <Mail size={20} strokeWidth={1.6} />
                        </span>
                        <div className="native-settings-account-name">
                          <p>{item.name}</p>
                          <span>{(item.provider ?? provider) === 'gmail' ? 'Gmail' : 'JMAP'}</span>
                        </div>
                        <span className="native-settings-account-access">
                          {item.isReadOnly ? 'Read-only access' : 'Read and send mail'}
                        </span>
                        {item.id === accountId ? (
                          <span className="native-settings-current-account">Current</span>
                        ) : (
                          selectAccount && (
                            <Button
                              size="small"
                              disabled={disconnectDisabled}
                              onClick={() => selectAccount(item.id)}
                            >
                              Switch
                            </Button>
                          )
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
                <section className="native-settings-disconnect">
                  <div>
                    <h3>Disconnect account</h3>
                    <p>
                      Remove {account?.name || 'this account'} and its cached mail from this device.
                      Your mail stays on the server. You can reconnect at any time.
                    </p>
                  </div>
                  <Button
                    size="small"
                    disabled={disconnectDisabled}
                    onClick={disconnect}
                    className="native-settings-disconnect-button"
                  >
                    <MailMinus size={14} aria-hidden />
                    {disconnecting ? 'Disconnecting…' : 'Disconnect account'}
                  </Button>
                </section>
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
              <RepositorySettings />
              <RevenueCatSettings />
              <AppStoreSettings />
            </div>
          )}
          {section === 'tools' && <LocalToolsSettings manageDocker={() => navigate('docker')} />}
          {section === 'docker' && (
            <DockerManager tools={() => navigate('tools')} onStatusChange={setDockerStatus} />
          )}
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
