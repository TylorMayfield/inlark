import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from '../apps/desktop/node_modules/react'
import { renderToStaticMarkup } from '../apps/desktop/node_modules/react-dom/server'
import type { NativeList } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import { commitNativeMailChange } from '../apps/desktop/src/renderer/src/native-mail/mutations'
import {
  NativeMailProvider,
  useNativeMailServices,
} from '../apps/desktop/src/renderer/src/native-mail/runtime'
import { createNativeMailServices } from '../apps/desktop/src/renderer/src/native-mail/services'
import { NativeMailCache, nativeMailKeys } from '../apps/desktop/src/renderer/src/native-mail-cache'

const caches: NativeMailCache[] = []
function cache() {
  const result = new NativeMailCache({
    read: async () => undefined,
    write: async () => {},
    remove: async () => {},
  })
  caches.push(result)
  return result
}
afterEach(async () => {
  for (const saved of caches.splice(0)) {
    await saved.flush()
    saved.client.clear()
  }
})

describe('native mail service boundary', () => {
  it('keeps injected transports isolated across workspace instances', async () => {
    const first = vi.fn(async <T>() => [] as T)
    const second = vi.fn(async <T>() => [] as T)
    const one = createNativeMailServices(first)
    const two = createNativeMailServices(second)
    await one.drafts.load('account-one', '1a')
    await two.followUp.list('account-two')
    expect(first.mock.calls).toEqual([
      ['gmail_draft_load', { accountId: 'account-one', draftId: '1a' }],
    ])
    expect(second.mock.calls).toEqual([['gmail_followup_list', { accountId: 'account-two' }]])
  })

  it('provides the supplied services to features without invoking a platform singleton', () => {
    const transport = vi.fn(async <T>() => undefined as T)
    const services = createNativeMailServices(transport)
    const replacement = {
      ...services,
      drafts: { ...services.drafts, supported: async () => false },
    }
    const supplied: unknown[] = []
    function Probe() {
      supplied.push(useNativeMailServices())
      return null
    }
    renderToStaticMarkup(
      createElement(NativeMailProvider, {
        services,
        cache: cache(),
        children: createElement(
          'div',
          null,
          createElement(Probe),
          createElement(NativeMailProvider, {
            services: replacement,
            cache: cache(),
            children: createElement(Probe),
          }),
          createElement(Probe),
        ),
      }),
    )
    expect(supplied).toEqual([services, replacement, services])
    expect(transport).not.toHaveBeenCalled()
  })

  it('rejects a feature rendered outside its workspace provider with a useful error', () => {
    function Probe() {
      useNativeMailServices()
      return null
    }
    expect(() => renderToStaticMarkup(createElement(Probe))).toThrow('NativeMailProvider')
  })

  it('keeps a deletion speculative until the injected mail provider confirms it', async () => {
    const saved = cache()
    const key = nativeMailKeys.list('gmail', 'one', 'inbox', 0, 30, '')
    const page: NativeList = {
      position: 0,
      total: 1,
      emails: [{ id: 'email', threadId: 'thread', hasAttachment: false }],
    }
    saved.client.setQueryData(key, page)
    let confirm!: () => void
    const client = {
      archive: vi.fn(),
      setRead: vi.fn(),
      setStarred: vi.fn(),
      trash: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            confirm = resolve
          }),
      ),
    }
    const input = {
      accountId: 'one',
      emailId: 'email',
      threadId: 'thread',
      change: { trash: true as const, folderId: 'inbox' },
    }
    const pending = saved.changes.begin(input)!
    const request = commitNativeMailChange(saved, client, input)
    expect(saved.changes.project(key, page).emails).toEqual([])
    expect(saved.client.getQueryData(key)).toEqual(page)
    confirm()
    await request
    saved.changes.end(pending)
    expect(saved.client.getQueryData(key)).toEqual({ ...page, total: 0, emails: [] })
    expect(client.trash).toHaveBeenCalledExactlyOnceWith('one', 'email', false)
  })

  it('retains the last confirmed cache when a provider rejects a grouped action', async () => {
    const saved = cache()
    const key = nativeMailKeys.list('gmail', 'one', 'inbox', 0, 30, '')
    const page: NativeList = {
      position: 0,
      total: 1,
      emails: [{ id: 'email', threadId: 'thread', threadSize: 2, hasAttachment: false }],
    }
    saved.client.setQueryData(key, page)
    const client = {
      archive: vi.fn(),
      trash: vi.fn(),
      setStarred: vi.fn(),
      setRead: vi.fn(async () => {
        throw new Error('Rejected')
      }),
    }
    const input = {
      accountId: 'one',
      emailId: 'email',
      threadId: 'thread',
      change: { read: true },
      conversation: { threadId: 'thread', folderId: 'inbox' },
    }
    const pending = saved.changes.begin(input)!
    await expect(commitNativeMailChange(saved, client, input)).rejects.toThrow('Rejected')
    saved.changes.end(pending)
    expect(saved.client.getQueryData(key)).toEqual(page)
    expect(saved.changes.project(key, page)).toEqual(page)
    expect(client.setRead).toHaveBeenCalledExactlyOnceWith('one', 'email', true, true)
  })
})
