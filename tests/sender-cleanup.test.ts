import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A small hook driver keeps real state, refs and effect dependencies between
// renders; native IPC and the browser timer are the external boundaries.
const hooks = vi.hoisted(() => ({
  slots: [] as any[],
  cursor: 0,
  effects: [] as (() => void)[],
  invoke: vi.fn(),
}))
vi.mock('../apps/desktop/node_modules/@tauri-apps/api/core', () => ({ invoke: hooks.invoke }))
vi.mock('../apps/desktop/node_modules/react', () => ({
  useState(initial: unknown) {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = initial
    return [
      hooks.slots[index],
      (next: any) => {
        hooks.slots[index] = typeof next === 'function' ? next(hooks.slots[index]) : next
      },
    ]
  },
  useRef(current: unknown) {
    const index = hooks.cursor++
    return (hooks.slots[index] ??= { current })
  },
  useCallback(fn: unknown, deps: unknown[]) {
    const index = hooks.cursor++
    const previous = hooks.slots[index]
    if (!previous || !deps.every((value, i) => Object.is(value, previous.deps[i])))
      hooks.slots[index] = { deps, fn }
    return hooks.slots[index].fn
  },
  useEffect(fn: () => void | (() => void), deps: unknown[]) {
    const index = hooks.cursor++
    const previous = hooks.slots[index]
    if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return
    hooks.effects.push(() => {
      previous?.cleanup?.()
      hooks.slots[index] = { deps, cleanup: fn() }
    })
  },
}))

import { useSenderCleanup } from '../apps/desktop/src/renderer/src/use-sender-cleanup'

const accountId = 'gmail-test'
const rule = {
  sender: 'sender@example.com',
  days: 3,
  keepUnread: false,
  createdAt: Date.now() / 1000,
}
const moved = vi.fn()
function render(enabled = true, idle = true) {
  hooks.cursor = 0
  const result = useSenderCleanup(accountId, enabled, idle, moved)
  hooks.effects.splice(0).forEach((effect) => effect())
  return result
}
async function flush() {
  await Promise.resolve()
  await Promise.resolve()
}

beforeEach(() => {
  hooks.slots = []
  hooks.effects = []
  hooks.invoke.mockReset()
  moved.mockClear()
  hooks.invoke.mockImplementation(async (command) =>
    command === 'gmail_cleanup_tick' ? 2 : [rule],
  )
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
    }),
  )
})
afterEach(() => {
  hooks.slots.forEach((slot) => slot?.cleanup?.())
  vi.unstubAllGlobals()
})

describe('sender cleanup scheduling', () => {
  it('checks existing mail for a freshly saved three-day rule and refreshes after moving', async () => {
    render()
    await flush()
    render()
    await flush()
    const cleanup = render()
    expect(hooks.invoke).toHaveBeenCalledWith('gmail_cleanup_tick', { accountId })
    expect(cleanup.revision).toBe(1)
    expect(moved).toHaveBeenCalledExactlyOnceWith(2)
    expect(hooks.invoke.mock.calls.filter(([cmd]) => cmd === 'gmail_cleanup_tick')).toHaveLength(1)
  })

  it('checks again after adding a rule even within the normal check interval', async () => {
    render()
    await flush()
    render()
    await flush()
    const cleanup = render()
    const next = { ...rule, sender: 'other@example.com' }
    hooks.invoke.mockResolvedValueOnce([rule, next])
    expect(
      await cleanup.modify('gmail_cleanup_add', {
        sender: next.sender,
        days: 3,
        keepUnread: false,
      }),
    ).toBe(true)
    render()
    await flush()
    expect(hooks.invoke.mock.calls.filter(([cmd]) => cmd === 'gmail_cleanup_tick')).toHaveLength(2)
  })

  it('waits until mail is idle and does not run when disconnected', async () => {
    render(true, false)
    await flush()
    render(true, false)
    expect(hooks.invoke).not.toHaveBeenCalledWith('gmail_cleanup_tick', expect.anything())
    render(true, true)
    await flush()
    expect(hooks.invoke).toHaveBeenCalledWith('gmail_cleanup_tick', { accountId })
    hooks.invoke.mockClear()
    render(false)
    await flush()
    expect(hooks.invoke).not.toHaveBeenCalled()
  })
})
