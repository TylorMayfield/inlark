import { describe, expect, it, vi } from 'vitest'
import { createLocalToolServices } from '../apps/desktop/src/renderer/src/local-tools/services'
import { createDockerServices } from '../apps/desktop/src/renderer/src/docker/services'
import { containerActions, filterContainers } from '../apps/desktop/src/renderer/src/docker/model'
import type { DockerContainer } from '../apps/desktop/src/renderer/src/docker/contracts'

describe('local tool services', () => {
  it('keeps the renderer behind typed tool operations', async () => {
    const invoke = vi.fn().mockResolvedValue(undefined)
    const tools = createLocalToolServices(invoke, true)
    await tools.check(false)
    await tools.check(true)
    await tools.manage('docker')
    await tools.guide('docker')
    expect(invoke.mock.calls).toEqual([
      ['local_tools_status', { updates: false }],
      ['local_tools_status', { updates: true }],
      ['local_tool_manage', { tool: 'docker' }],
      ['open_mail_link', { url: 'https://docs.docker.com/get-started/get-docker/' }],
    ])
  })

  it('pins mutations and logs to the context shown with the containers', async () => {
    const invoke = vi.fn().mockResolvedValue(undefined)
    const docker = createDockerServices(invoke, true)
    const id = 'a'.repeat(64)
    await docker.action('desktop-linux', id, 'stop')
    await docker.logs('desktop-linux', id)
    expect(invoke.mock.calls).toEqual([
      ['docker_container_action', { context: 'desktop-linux', id, action: 'stop' }],
      ['docker_container_logs', { context: 'desktop-linux', id }],
    ])
  })
})

describe('container management', () => {
  it('offers lifecycle actions appropriate to the actual state', () => {
    expect(containerActions('running')).toEqual(['stop', 'restart'])
    expect(containerActions('exited')).toEqual(['start'])
    expect(containerActions('created')).toEqual(['start'])
    for (const state of ['dead', 'removing', 'paused', 'unknown'])
      expect(containerActions(state)).toEqual([])
  })

  it('combines state and text filters without altering the original container list', () => {
    const running: DockerContainer = {
      id: 'a'.repeat(64),
      name: 'inlark-db',
      image: 'postgres:17',
      state: 'running',
      status: 'Up 3 hours',
      ports: '127.0.0.1:5432->5432/tcp',
    }
    const exited: DockerContainer = {
      ...running,
      id: 'b'.repeat(64),
      name: 'preview-worker',
      state: 'exited',
      image: 'node:24',
      ports: '',
    }
    const containers = [running, exited]
    expect(filterContainers(containers, 'POSTGRES', 'running')).toEqual([running])
    expect(filterContainers(containers, '5432', 'all')).toEqual([running])
    expect(filterContainers(containers, ' worker ', 'stopped')).toEqual([exited])
    expect(filterContainers(containers, 'postgres', 'stopped')).toEqual([])
    expect(containers).toEqual([running, exited])
  })
})
