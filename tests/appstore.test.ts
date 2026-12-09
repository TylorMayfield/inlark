import { describe, expect, it } from 'vitest'
import {
  currentVersions,
  loadForApps,
  needsAttention,
} from '../apps/desktop/src/renderer/src/appstore/model'
import { mailNavigation } from '../apps/desktop/src/renderer/src/native-mail/navigation/navigation-state'
import { activeWorkspaceModule } from '../apps/desktop/src/renderer/src/native-mail/navigation/workspace-modules'

const version = (id: string, state: string, createdDate: string, platform = 'IOS') => ({
  id,
  platform,
  versionString: id,
  appVersionState: state,
  appStoreState: null,
  createdDate,
})

describe('App Store Connect', () => {
  it('shows the newest version and the one on sale for each platform', () => {
    const rows = currentVersions([
      version('1', 'REPLACED_WITH_NEW_VERSION', '2026-01-01'),
      version('2', 'READY_FOR_DISTRIBUTION', '2026-02-01'),
      version('3', 'REJECTED', '2026-03-01'),
      version('mac', 'READY_FOR_DISTRIBUTION', '2026-01-01', 'MAC_OS'),
    ])
    expect(rows.map((row) => row.id)).toEqual(['3', '2', 'mac'])
  })

  it('flags states that wait on the developer', () => {
    expect(needsAttention('METADATA_REJECTED')).toBe(true)
    expect(needsAttention('PENDING_DEVELOPER_RELEASE')).toBe(true)
    expect(needsAttention('DEVELOPER_REJECTED')).toBe(false)
  })

  it('keeps other apps when one fails', async () => {
    const apps = ['a', 'b'].map((id) => ({ id, name: id, bundleId: id }))
    const results = await loadForApps(apps, async (id) => {
      if (id === 'a') throw 'Denied'
      return [id]
    })
    expect(results.map((result) => result.error ?? result.items)).toEqual(['Denied', ['b']])
  })

  it('belongs to Code and survives an account switch', () => {
    expect(activeWorkspaceModule('app-store', false)).toBe('code')
    const state = {
      accountId: 'one',
      folder: '',
      page: 0,
      selected: '',
      landing: 'mail' as const,
      panel: 'app-store' as const,
    }
    expect(mailNavigation(state, { type: 'account', id: 'two' }).panel).toBe('app-store')
  })
})
