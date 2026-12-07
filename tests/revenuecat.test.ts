import { describe, expect, it, vi } from 'vitest'
import { createRevenueCatServices } from '../apps/desktop/src/renderer/src/revenuecat/services'
import { revenueProjectDirectory } from '../apps/desktop/src/renderer/src/revenuecat/project-directory'
import {
  metricValue,
  periodLabel,
  revenueDashboard,
  revenueTab,
} from '../apps/desktop/src/renderer/src/revenuecat/model'
import {
  activeWorkspaceModule,
  workspaceModules,
} from '../apps/desktop/src/renderer/src/native-mail/navigation/workspace-modules'
import {
  mailNavigation,
  type MailNavigationState,
} from '../apps/desktop/src/renderer/src/native-mail/navigation/navigation-state'

describe('RevenueCat workspace', () => {
  it('discovers every accessible project, including a saved selection on a later page', async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce({ items: [{ id: 'one', name: 'One' }], nextCursor: null })
      .mockResolvedValueOnce({ items: [{ id: 'one', name: 'One' }], nextCursor: 'one' })
      .mockResolvedValueOnce({ items: [{ id: 'two', name: 'Two' }], nextCursor: 'two' })
      .mockResolvedValueOnce({ items: [{ id: 'three', name: 'Three' }], nextCursor: null })
    expect((await revenueProjectDirectory(load)).items.map((p) => p.id)).toEqual(['one'])
    expect((await revenueProjectDirectory(load)).items.map((p) => p.id)).toEqual([
      'one',
      'two',
      'three',
    ])
    expect(load.mock.calls.map(([cursor]) => cursor)).toEqual([undefined, undefined, 'one', 'two'])
  })

  it('does not return a partial directory when a later page fails', async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce({ items: [{ id: 'one', name: 'One' }], nextCursor: 'one' })
      .mockRejectedValueOnce(new Error('Access check failed'))
    await expect(revenueProjectDirectory(load)).rejects.toThrow('Access check failed')
  })

  it('removes revoked projects on the next complete refresh and deduplicates page overlaps', async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        items: [
          { id: 'one', name: 'Old' },
          { id: 'revoked', name: 'Revoked' },
        ],
        nextCursor: null,
      })
      .mockResolvedValueOnce({ items: [{ id: 'one', name: 'Old' }], nextCursor: 'one' })
      .mockResolvedValueOnce({
        items: [
          { id: 'one', name: 'Updated' },
          { id: 'two', name: 'Two' },
        ],
        nextCursor: null,
      })
    expect((await revenueProjectDirectory(load)).items).toHaveLength(2)
    expect((await revenueProjectDirectory(load)).items).toEqual([
      { id: 'one', name: 'Updated' },
      { id: 'two', name: 'Two' },
    ])
  })

  it('rejects cycling project pagination instead of looping forever', async () => {
    const load = vi
      .fn()
      .mockResolvedValue({ items: [{ id: 'one', name: 'One' }], nextCursor: 'one' })
    await expect(revenueProjectDirectory(load)).rejects.toThrow('repeated project page')
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('preserves the native-reported key category across project pages', async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        items: [{ id: 'one', name: 'One' }],
        nextCursor: 'one',
        keyKind: 'developer',
      })
      .mockResolvedValueOnce({
        items: [{ id: 'two', name: 'Two' }],
        nextCursor: null,
        keyKind: 'developer',
      })
    expect((await revenueProjectDirectory(load)).keyKind).toBe('developer')
  })

  it('rejects a credential-category change while collecting project pages', async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        items: [{ id: 'one', name: 'One' }],
        nextCursor: 'one',
        keyKind: 'developer',
      })
      .mockResolvedValueOnce({ items: [], nextCursor: null, keyKind: 'project-secret' })
    await expect(revenueProjectDirectory(load)).rejects.toThrow('connection changed')
  })

  it('formats actual currency units and distinguishes zero values from missing data', () => {
    const metric = {
      id: 'revenue',
      name: 'Revenue',
      description: '',
      period: 'P28D',
      unit: '$',
      value: 0.99,
    }
    expect(metricValue(metric, 'USD')).toContain('0.99')
    expect(metricValue({ ...metric, value: 0 }, 'USD')).toContain('0.00')
    expect(metricValue({ ...metric, unit: '#', value: 69 }, 'USD')).toBe('69')
    expect(metricValue({ ...metric, value: NaN }, 'USD')).toBe('—')
    expect(periodLabel('P0D')).toBe('Current total')
    expect(periodLabel('P28D')).toBe('Last 28 days')
  })

  it('uses RevenueCat’s dashboard ID format and restores only supported views', () => {
    expect(revenueDashboard('proj92ad7aa5')).toBe(
      'https://app.revenuecat.com/projects/92ad7aa5/overview',
    )
    expect(revenueTab('customers')).toBe('customers')
    expect(revenueTab('invalid')).toBe('overview')
  })

  it('lives in Code independently of Gmail and preserves its location across email account changes', () => {
    expect(
      workspaceModules.find((module) => module.id === 'code')?.requiresGmail,
    ).toBeFalsy()
    const mail: MailNavigationState = {
      accountId: 'one',
      folder: 'archive',
      page: 2,
      selected: 'old',
      landing: 'mail',
      panel: null,
    }
    const revenue = mailNavigation(mail, { type: 'panel', panel: 'revenue' })
    expect(revenue.selected).toBe('')
    expect(activeWorkspaceModule(revenue.panel, false)).toBe('code')
    expect(mailNavigation(revenue, { type: 'account', id: 'jmap' }).panel).toBe('revenue')
    expect(mailNavigation(revenue, { type: 'close-panel' })).toEqual({ ...mail, selected: '' })
  })

  it('uses typed native commands with project, customer, and pagination scope', async () => {
    const invoke = vi.fn().mockResolvedValue({ items: [], nextCursor: null })
    const services = createRevenueCatServices(invoke, true)
    await services.customers('projone', 'person@example.com', 'customer1')
    expect(invoke).toHaveBeenLastCalledWith('revenuecat_customers', {
      projectId: 'projone',
      search: 'person@example.com',
      cursor: 'customer1',
    })
    await services.subscriptions('projtwo', 'user/with?characters', 'sub1')
    expect(invoke).toHaveBeenLastCalledWith('revenuecat_subscriptions', {
      projectId: 'projtwo',
      customerId: 'user/with?characters',
      cursor: 'sub1',
    })
    await services.connect('sk_fixture_secret')
    expect(invoke).toHaveBeenLastCalledWith('revenuecat_connect', { token: 'sk_fixture_secret' })
  })
})
