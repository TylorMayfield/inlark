import type { Settings } from '@inlark/core'
import {
  Coffee,
  Keyboard,
  Lock,
  LockKeyhole,
  LockOpen,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Rows3,
  Settings as SettingsIcon,
  Sun,
  UserRound,
} from '@inlark/ui/icons'
import type { Command } from '../CommandPalette'
import type { ShortcutId } from '../shortcuts'

export function preferenceCommands({
  settings,
  density,
  collapsed,
  vault,
  hasAccounts,
  keys,
  savePreferences,
  toggleDensity,
  toggleSidebar,
  openSettings,
  lockKeys,
  unlockKeys,
  showShortcuts,
  learnShortcuts,
  support,
}: {
  settings: Settings
  density: 'compact' | 'comfortable'
  collapsed: boolean
  vault?: 'absent' | 'locked' | 'unlocked'
  hasAccounts: boolean
  keys: (id: ShortcutId) => string | undefined
  savePreferences: (patch: Partial<Settings>) => Promise<unknown>
  toggleDensity: () => void
  toggleSidebar: () => void
  openSettings: (tab?: string) => void
  lockKeys: () => void
  unlockKeys: () => void
  showShortcuts: () => void
  learnShortcuts: () => void
  support: () => void
}): Command[] {
  return [
    ...(['dark', 'light', 'system'] as const).map((theme) => ({
      id: 'theme-' + theme,
      group: 'Preferences',
      label: { dark: 'Dark theme', light: 'Light theme', system: 'Match system theme' }[theme],
      icon: { dark: Moon, light: Sun, system: Monitor }[theme],
      keywords: 'appearance theme mode colour color',
      checked: settings.theme === theme,
      run: () => void savePreferences({ theme }),
    })),
    {
      id: 'density',
      group: 'Preferences',
      label: density === 'compact' ? 'Comfortable density' : 'Compact density',
      icon: Rows3,
      key: keys('toggleDensity'),
      keywords: 'display rows spacing list',
      run: toggleDensity,
    },
    {
      id: 'sidebar',
      group: 'Preferences',
      label: collapsed ? 'Expand sidebar' : 'Collapse sidebar',
      icon: collapsed ? PanelLeftOpen : PanelLeftClose,
      key: keys('toggleSidebar'),
      keywords: 'navigation panel hide show',
      run: toggleSidebar,
    },
    {
      id: 'settings',
      group: 'Preferences',
      label: 'Settings',
      icon: SettingsIcon,
      key: keys('settings'),
      keywords: 'preferences options',
      run: () => openSettings(),
    },
    {
      id: 'accounts',
      group: 'Preferences',
      label: 'Manage accounts',
      icon: UserRound,
      keywords: 'add connect sign in',
      run: () => openSettings('accounts'),
    },
    {
      id: 'signatures',
      group: 'Preferences',
      label: 'Edit signatures',
      icon: PenLine,
      keywords: 'sign-off',
      run: () => openSettings('signatures'),
    },
    {
      id: 'encryption',
      group: 'Preferences',
      label: 'Encryption settings',
      icon: LockKeyhole,
      keywords: 'openpgp pgp gpg keys security privacy backup',
      run: () => openSettings('encryption'),
    },
    ...(vault === 'unlocked'
      ? [
          {
            id: 'lock-keys',
            group: 'Preferences',
            label: 'Lock encryption keys',
            icon: Lock,
            keywords: 'vault openpgp security',
            run: lockKeys,
          },
        ]
      : vault === 'locked'
        ? [
            {
              id: 'unlock-keys',
              group: 'Preferences',
              label: 'Unlock encryption keys',
              icon: LockOpen,
              keywords: 'vault openpgp security',
              run: unlockKeys,
            },
          ]
        : []),
    {
      id: 'shortcuts',
      group: 'Help',
      label: 'Keyboard shortcuts',
      icon: Keyboard,
      key: keys('shortcuts'),
      keywords: 'help keys hotkeys',
      run: showShortcuts,
    },
    ...(hasAccounts
      ? [
          {
            id: 'first-keys',
            group: 'Help',
            label: 'Learn the essential shortcuts',
            icon: Keyboard,
            keywords: 'getting started intro introduction tutorial guide onboarding keys basics',
            run: learnShortcuts,
          },
        ]
      : []),
    {
      id: 'shortcut-settings',
      group: 'Help',
      label: 'Customize keyboard shortcuts',
      icon: Keyboard,
      keywords: 'hotkeys keys bindings change edit',
      run: () => openSettings('shortcuts'),
    },
    {
      id: 'support',
      group: 'Help',
      label: 'Buy me a coffee',
      icon: Coffee,
      keywords: 'support donate donation sponsor tip thanks',
      run: support,
    },
  ]
}
