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
import {
  stringPreference,
  useRepositoryPreference,
} from '../apps/desktop/src/renderer/src/repositories/useRepositoryPreference'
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
describe('repository workflow persistence', () => {
  it('restores the selected result view after closing and reopening the workspace', () => {
    storage()
    const [, set] = useRepositoryPreference('one', 'view', 'results', stringPreference)
    set('coverage')
    state.value = undefined
    expect(useRepositoryPreference('one', 'view', 'results', stringPreference)[0]).toBe('coverage')
  })
  it('isolates project state when changing repositories', () => {
    storage()
    const [, set] = useRepositoryPreference('one', 'run', '', stringPreference)
    set('run-1')
    expect(useRepositoryPreference('two', 'run', '', stringPreference)[0]).toBe('')
    state.value = undefined
    expect(useRepositoryPreference('one', 'run', '', stringPreference)[0]).toBe('run-1')
  })
  it('falls back cleanly when saved preferences are damaged or storage is unavailable', () => {
    const values = storage()
    values.set('inlark.repository-view.v1:one:view', '{broken')
    expect(useRepositoryPreference('one', 'view', 'results', stringPreference)[0]).toBe('results')
    state.value = undefined
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    })
    const [, set] = useRepositoryPreference('one', 'view', 'results', stringPreference)
    expect(() => set('coverage')).not.toThrow()
  })
})
