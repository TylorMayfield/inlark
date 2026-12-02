import { describe, expect, it, vi } from 'vitest'
import type { DesktopMailAPI } from '@inlark/core'
import { dispatchMail, type MailHandlers } from '../apps/desktop/src/main/mail-dispatch'
import { createTauriPreviewAPI } from '../apps/desktop/src/renderer/src/tauri-preview'

describe('Tauri fixture boundary', () => {
  it('uses normal fixture methods but never touches credential or native operations', async () => {
    const bootstrap = vi.fn(async () => ({ accounts: ['sample'] }))
    const forbidden = vi.fn()
    const api = createTauriPreviewAPI({
      bootstrap,
      discover: forbidden,
      testConnection: forbidden,
      connect: forbidden,
      startMicrosoftSignIn: forbidden,
      stageAttachments: forbidden,
      attachment: forbidden,
      openExternal: forbidden,
      senderAvatar: forbidden,
    } as unknown as DesktopMailAPI)
    expect(await api.bootstrap()).toEqual({ accounts: ['sample'] })
    await expect(api.discover('person@example.test')).rejects.toThrow(/disabled/)
    await expect(api.startMicrosoftSignIn('person@example.test')).rejects.toThrow(/disabled/)
    await expect(Reflect.apply(api.testConnection, null, [{}])).rejects.toThrow(/disabled/)
    await expect(Reflect.apply(api.connect, null, [{}])).rejects.toThrow(/disabled/)
    await expect(api.stageAttachments()).rejects.toThrow(/disabled/)
    await expect(Reflect.apply(api.attachment, null, ['sample'])).rejects.toThrow(/disabled/)
    await expect(api.openExternal('https://example.test')).rejects.toThrow(/disabled/)
    expect(await api.senderAvatar('example@example.test')).toBeNull()
    expect(bootstrap).toHaveBeenCalledTimes(1)
    expect(forbidden).not.toHaveBeenCalled()
  })
})

describe('validated mail transport', () => {
  it('dispatches only allowlisted methods with schema-parsed arguments', () => {
    const discover = vi.fn().mockReturnValue('discovered')
    const handlers = { discover } as unknown as MailHandlers
    expect(dispatchMail(handlers, 'discover', ['person@example.test'])).toBe('discovered')
    expect(discover).toHaveBeenCalledWith('person@example.test')
    expect(() => dispatchMail(handlers, 'discover', [42])).toThrow(/Invalid input/)
    expect(() => dispatchMail(handlers, '__proto__', [])).toThrow(/Unsupported desktop/)
    expect(() => dispatchMail(handlers, 'toString', [])).toThrow(/Unsupported desktop/)
    expect(discover).toHaveBeenCalledTimes(1)
  })
})

describe('Tauri Rust preference bridge', () => {
  const settings = { theme: 'dark' } as Awaited<ReturnType<DesktopMailAPI['settings']>>
  const sampleAPI = (write = vi.fn(async (value) => value)) =>
    ({
      bootstrap: async () => ({ settings, demo: true, secureStorage: false }),
      settings: write,
    }) as unknown as DesktopMailAPI

  it('restores the native preference and persists only the theme over IPC', async () => {
    const setTheme = vi.fn(async () => {})
    const api = createTauriPreviewAPI(sampleAPI(), {
      info: async () => ({
        apiVersion: 1,
        mode: 'tauri-preview',
        realMail: false,
        version: '0.3.0',
        theme: 'light',
      }),
      setTheme,
    })
    expect(await api.bootstrap()).toMatchObject({
      settings: { theme: 'light' },
      version: '0.3.0',
      demo: true,
      secureStorage: false,
    })
    await api.settings({ ...settings, theme: 'system', remoteImages: true })
    expect(setTheme).toHaveBeenCalledExactlyOnceWith('system')
  })

  it('rejects incompatible runtime information and does not cache a failed native write', async () => {
    const write = vi.fn()
    const api = createTauriPreviewAPI(sampleAPI(write), {
      info: async () => ({ apiVersion: 2, mode: 'production', realMail: true }),
      setTheme: async () => {
        throw new Error('Native write failed')
      },
    })
    await expect(api.bootstrap()).rejects.toThrow(/unsupported response/)
    await expect(api.settings(settings)).rejects.toThrow('Native write failed')
    expect(write).not.toHaveBeenCalled()
  })
})
