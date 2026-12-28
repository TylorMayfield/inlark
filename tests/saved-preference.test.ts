import { afterEach, describe, expect, it, vi } from 'vitest'
const { state } = vi.hoisted(() => ({ state: { value: undefined as unknown } }))
vi.mock('../apps/desktop/node_modules/react', () => ({
  useState: (initial: unknown) => {
    if (state.value === undefined) state.value = typeof initial === 'function' ? initial() : initial
    return [
      state.value,
      (action: unknown) => {
        state.value = typeof action === 'function' ? action(state.value) : action
      },
    ]
  },
  useCallback: (value: unknown) => value,
}))
import { useSavedPreference } from '../apps/desktop/src/renderer/src/saved-preference'
const stringPreference = (value: unknown): value is string => typeof value === 'string'
afterEach(() => {
  state.value = undefined
  vi.unstubAllGlobals()
})
function storage() {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
  return values
}
describe('saved view preferences', () => {
  it('restores the selected result view after closing and reopening the workspace', () => {
    storage()
    const [, set] = useSavedPreference('one', 'view', 'results', stringPreference)
    set('coverage')
    state.value = undefined
    expect(useSavedPreference('one', 'view', 'results', stringPreference)[0]).toBe('coverage')
  })
  it('isolates each scope', () => {
    storage()
    const [, set] = useSavedPreference('one', 'run', '', stringPreference)
    set('run-1')
    expect(useSavedPreference('two', 'run', '', stringPreference)[0]).toBe('')
    state.value = undefined
    expect(useSavedPreference('one', 'run', '', stringPreference)[0]).toBe('run-1')
  })
  it('falls back cleanly when saved preferences are damaged or storage is unavailable', () => {
    const values = storage()
    values.set('inlark.repository-view.v1:one:view', '{broken')
    expect(useSavedPreference('one', 'view', 'results', stringPreference)[0]).toBe('results')
    state.value = undefined
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    })
    const [, set] = useSavedPreference('one', 'view', 'results', stringPreference)
    expect(() => set('coverage')).not.toThrow()
  })
})
