import { describe, expect, it, vi } from 'vitest'
import { maestroAppBlocker } from '../apps/desktop/src/renderer/src/qa/maestro-apps'
import { createRepositoryServices } from '../apps/desktop/src/renderer/src/repositories/services'

describe('Maestro app setup', () => {
  it('blocks runs when any selected app is missing, including after installing an unrelated APK', () => {
    expect(
      maestroAppBlocker({
        apps: [
          { appId: 'com.example.other', installed: true },
          { appId: 'com.example.target', installed: false },
        ],
        uncheckedFiles: [],
      }),
    ).toContain('Install')
    expect(
      maestroAppBlocker({
        apps: [{ appId: 'com.example.target', installed: true }],
        uncheckedFiles: [],
      }),
    ).toBe('')
    expect(maestroAppBlocker({ apps: [], uncheckedFiles: ['.maestro/dynamic.yaml'] })).toBe('')
  })

  it('scopes app inspection and native APK selection to the selected repository, device, and tests', async () => {
    const status = { apps: [{ appId: 'com.example.target', installed: true }], uncheckedFiles: [] }
    const output = vi.fn()
    let receive = (_chunk: string) => {}
    const channel = { fixture: 'output' }
    const invoke = vi.fn(async <T>(command: string) => {
      if (command === 'repository_maestro_install_app') receive('Success\n')
      return status as T
    })
    const services = createRepositoryServices(invoke, true, undefined, (callback) => {
      receive = callback
      return channel
    })
    const request = { deviceId: 'emulator-5554', files: ['.maestro/first-win.yaml'] }
    expect(await services.flows.maestroApps('app', request)).toBe(status)
    expect(await services.flows.installMaestroApp('app', request, output)).toBe(status)
    expect(invoke.mock.calls).toEqual([
      ['repository_maestro_apps', { repositoryId: 'app', request }],
      ['repository_maestro_install_app', { repositoryId: 'app', request, onOutput: channel }],
    ])
    expect(output).toHaveBeenCalledExactlyOnceWith('Success\n')
    receive('late output')
    expect(output).toHaveBeenCalledTimes(1)
  })

  it('preserves native picker cancellation without reporting a successful install', async () => {
    const services = createRepositoryServices(async <T>() => null as T, true)
    expect(
      await services.flows.installMaestroApp('app', {
        deviceId: 'emulator-5554',
        files: ['.maestro/first-win.yaml'],
      }),
    ).toBeNull()
  })
})
