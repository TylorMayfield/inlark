import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  NativeList,
  NativeMessage,
} from '../apps/desktop/src/renderer/src/native-mail/contracts'
import { NativeMailCache, nativeMailKeys } from '../apps/desktop/src/renderer/src/native-mail-cache'
import { useMailActions } from '../apps/desktop/src/renderer/src/native-mail/inbox/useMailActions'
import { useMailSelection } from '../apps/desktop/src/renderer/src/native-mail/inbox/useMailSelection'

const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  dirty: false,
  effects: [] as (() => void)[],
  cache: undefined as unknown,
  gmail: undefined as unknown,
}))

// Run the real selection and action hooks across renders, with deferred provider responses.
vi.mock('../apps/desktop/node_modules/react', async (original) => ({
  ...(await original<object>()),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = initial
    return [
      hooks.slots[index],
      (update: unknown) => {
        hooks.slots[index] = typeof update === 'function' ? update(hooks.slots[index]) : update
        hooks.dirty = true
      },
    ]
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++
    hooks.slots[index] ??= { current: initial }
    return hooks.slots[index]
  },
  useLayoutEffect: (effect: () => void, dependencies: unknown[]) => {
    const index = hooks.cursor++
    const previous = hooks.slots[index] as unknown[] | undefined
    if (!previous || dependencies.some((value, index) => value !== previous[index])) {
      hooks.slots[index] = dependencies
      hooks.effects.push(effect)
    }
  },
}))
vi.mock('../apps/desktop/src/renderer/src/native-mail/runtime', () => ({
  useNativeMailCache: () => hooks.cache,
  useNativeMailServices: () => ({ gmail: hooks.gmail }),
}))

const caches: NativeMailCache[] = []
afterEach(async () => {
  for (const cache of caches.splice(0)) {
    await cache.flush()
    cache.client.clear()
  }
  hooks.slots.length = 0
  hooks.effects.length = 0
  vi.unstubAllGlobals()
})

function mailbox() {
  const cache = new NativeMailCache({
    read: async () => undefined,
    write: async () => {},
    remove: async () => {},
  })
  caches.push(cache)
  hooks.cache = cache
  const key = nativeMailKeys.list('gmail', 'account', 'inbox', 0, 30, '')
  const emails: NativeMessage[] = ['a', 'b', 'c', 'd'].map((id) => ({
    id,
    threadId: `thread-${id}`,
    subject: id,
    hasAttachment: false,
    keywords: {},
  }))
  cache.client.setQueryData(key, { position: 0, total: emails.length, emails })
  const requests: {
    action: string
    emailId: string
    resolve: () => void
    reject: (error: Error) => void
  }[] = []
  const request = (action: string) => (_accountId: string, emailId: string) =>
    new Promise<void>((resolve, reject) => requests.push({ action, emailId, resolve, reject }))
  hooks.gmail = {
    trash: request('trash'),
    archive: request('archive'),
    setRead: request('read'),
    setStarred: request('star'),
  }
  let scope = 'inbox'
  let selected = ''
  const disconnectingNow = { current: false }
  const focus = vi.fn()
  const visible = () => cache.changes.project(key, cache.client.getQueryData<NativeList>(key)!)
  const list = {
    current: {
      focus,
      querySelectorAll: () => visible().emails.map((item) => ({ dataset: { mailRow: item.id } })),
    } as unknown as HTMLDivElement,
  }
  function render(nextScope = scope) {
    scope = nextScope
    function run() {
      hooks.cursor = 0
      hooks.dirty = false
      const entries = visible().emails
      const selection = useMailSelection({
        scope,
        entries,
        list,
        isPending: (item) => cache.changes.isBusy('account', item),
        disconnecting: disconnectingNow.current,
        disconnectingNow,
        keyboardDisabled: false,
      })
      const actions = useMailActions({
        accountId: 'account',
        provider: 'gmail',
        writable: true,
        queryFolder: 'inbox',
        activeFolder: { id: 'inbox', role: 'inbox', name: 'Inbox', sortOrder: 0 },
        folders: [],
        entries,
        selected,
        selection,
        disconnectingNow,
        messageFocus: { capture: vi.fn() },
        setSelected: (update) => {
          selected = typeof update === 'function' ? update(selected) : update
        },
        setNotice: vi.fn(),
        canArchive: true,
        prepareRemoval: vi.fn(),
      })
      hooks.effects.splice(0).forEach((effect) => effect())
      return { selection, ...actions }
    }
    let result = run()
    while (hooks.dirty) result = run()
    return result
  }
  return { cache, emails, requests, render, visible, focus, disconnectingNow }
}

describe('mail selection during background changes', () => {
  it('allows checkbox, range, page and keyboard selection while another deletion is pending', async () => {
    const view = mailbox()
    const deleting = view.render().changeMessage('trash', view.emails[0])
    const current = view.render().selection
    expect(current.disabled).toBe(false)
    expect(current.row(view.emails[1]).busy).toBe(false)
    current.row(view.emails[1]).toggle(false)
    view.render().selection.row(view.emails[3]).toggle(true)
    expect([...view.render().selection.checkedIds]).toEqual(['b', 'c', 'd'])
    view.render().selection.clear()
    view.render().selection.togglePage()
    expect([...view.render().selection.checkedIds]).toEqual(['b', 'c', 'd'])
    view.render().selection.togglePage()
    expect(view.render().selection.checkedEntries).toEqual([])

    vi.stubGlobal('Element', class {})
    view.render().selection.keys({
      key: 'a',
      ctrlKey: true,
      target: {},
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as never)
    expect([...view.render().selection.checkedIds]).toEqual(['b', 'c', 'd'])
    view.requests[0].resolve()
    await deleting
    expect([...view.render().selection.checkedIds]).toEqual(['b', 'c', 'd'])
  })

  it('keeps a new selection and focus when the previous bulk deletion completes', async () => {
    const view = mailbox()
    view.render().selection.row(view.emails[0]).toggle(false)
    view.render().selection.row(view.emails[1]).toggle(false)
    const deleting = view.render().changeSelection('trash')
    await vi.waitFor(() => expect(view.requests).toHaveLength(2))
    expect(view.visible().emails.map((item) => item.id)).toEqual(['c', 'd'])
    expect(view.render().selection.checkedEntries).toEqual([])
    expect(view.render().selection.disabled).toBe(false)
    view.render().selection.row(view.emails[2]).toggle(false)
    view.focus.mockClear()

    view.requests.forEach((request) => request.resolve())
    await deleting
    expect([...view.render().selection.checkedIds]).toEqual(['c'])
    expect(view.focus).not.toHaveBeenCalled()
    expect(view.requests.map((request) => request.emailId)).toEqual(['a', 'b'])
  })

  it('runs independent batches concurrently and rejects duplicate submissions before a rerender', async () => {
    const view = mailbox()
    view.render().selection.row(view.emails[0]).toggle(false)
    const current = view.render()
    const first = current.changeSelection('trash')
    await current.changeSelection('trash')
    view.render().selection.row(view.emails[1]).toggle(false)
    const second = view.render().changeSelection('trash')
    await vi.waitFor(() => expect(view.requests).toHaveLength(2))
    expect(view.requests.map((request) => request.emailId)).toEqual(['a', 'b'])
    expect(view.visible().emails.map((item) => item.id)).toEqual(['c', 'd'])

    view.requests[1].resolve()
    await second
    expect(view.render().selection.isBusy()).toBe(true)
    expect(view.render().selection.busy).toBe(true)
    view.render().selection.row(view.emails[2]).toggle(false)
    view.requests[0].resolve()
    await first
    expect(view.render().selection.busy).toBe(false)
    expect([...view.render().selection.checkedIds]).toEqual(['c'])
  })

  it.each(['unchanged', 'selected another', 'cleared', 'navigated'])(
    'restores failed targets only for an untouched selection: %s',
    async (interaction) => {
      const view = mailbox()
      view.render().selection.row(view.emails[0]).toggle(false)
      const deleting = view.render().changeSelection('trash')
      await vi.waitFor(() => expect(view.requests).toHaveLength(1))
      if (interaction === 'selected another')
        view.render().selection.row(view.emails[2]).toggle(false)
      if (interaction === 'cleared') view.render().selection.clear()
      if (interaction === 'navigated') view.render('archive')
      view.focus.mockClear()
      view.requests[0].reject(new Error('Rejected by Gmail'))
      await deleting
      expect([...view.render().selection.checkedIds]).toEqual(
        interaction === 'unchanged' ? ['a'] : interaction === 'selected another' ? ['c'] : [],
      )
      expect(view.visible().emails).toEqual(view.emails)
      expect(view.focus).not.toHaveBeenCalled()
    },
  )

  it('blocks only pending conversations and excludes them from page selection', async () => {
    const view = mailbox()
    const starring = view.render().changeMessage('star', view.emails[0])
    const selection = view.render().selection
    expect(selection.row(view.emails[0]).busy).toBe(true)
    expect(selection.row(view.emails[1]).busy).toBe(false)
    expect(selection.total).toBe(3)
    selection.row(view.emails[0]).toggle(false)
    expect(view.render().selection.checkedEntries).toEqual([])
    view.render().selection.togglePage()
    expect([...view.render().selection.checkedIds]).toEqual(['b', 'c', 'd'])
    const deleting = view.render().changeSelection('trash')
    await vi.waitFor(() => expect(view.requests).toHaveLength(4))
    expect(view.requests.map((request) => `${request.action}:${request.emailId}`)).toEqual([
      'star:a',
      'trash:b',
      'trash:c',
      'trash:d',
    ])
    view.requests.forEach((request) => request.resolve())
    await Promise.all([starring, deleting])
    expect(view.visible().emails.map((item) => item.id)).toEqual(['a'])
  })
})
