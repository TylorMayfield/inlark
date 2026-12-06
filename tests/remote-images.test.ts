import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  remoteImagesAllowed,
  setRemoteImagesAllowed,
} from '../apps/desktop/src/renderer/src/native-mail/settings/remote-images'

describe('native remote image preference', () => {
  beforeEach(() => {
    const values = new Map<string, string>()
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('blocks remote images until the user opts in, and saves both directions', () => {
    expect(remoteImagesAllowed()).toBe(false)
    expect(setRemoteImagesAllowed(true)).toBe(true)
    expect(localStorage.getItem('native-mail-remote-images')).toBe('true')
    expect(remoteImagesAllowed()).toBe(true)
    expect(setRemoteImagesAllowed(false)).toBe(true)
    expect(remoteImagesAllowed()).toBe(false)
  })

  it('notifies mounted readers only after saving the preference', () => {
    const changed = vi.fn(() => expect(remoteImagesAllowed()).toBe(true))
    window.addEventListener('native-mail-remote-images-changed', changed)
    setRemoteImagesAllowed(true)
    expect(changed).toHaveBeenCalledOnce()
  })

  it('fails closed for corrupt or inaccessible storage and reports a failed save', () => {
    localStorage.setItem('native-mail-remote-images', 'yes')
    expect(remoteImagesAllowed()).toBe(false)
    const changed = vi.fn()
    window.addEventListener('native-mail-remote-images-changed', changed)
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('Storage unavailable')
      },
      setItem: () => {
        throw new Error('Storage unavailable')
      },
    })
    expect(remoteImagesAllowed()).toBe(false)
    expect(setRemoteImagesAllowed(true)).toBe(false)
    expect(changed).not.toHaveBeenCalled()
  })
})
