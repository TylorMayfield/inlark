import { describe, expect, it, vi } from 'vitest'
import {
  cleanupCandidates,
  canDeleteContainer,
} from '../apps/desktop/src/renderer/src/docker/model'
import { createDockerServices } from '../apps/desktop/src/renderer/src/docker/services'
import type {
  DockerContainer,
  DockerResources,
} from '../apps/desktop/src/renderer/src/docker/contracts'

const container = (state: string): DockerContainer => ({
  id: state,
  name: state,
  state,
  image: 'node:24',
  status: state,
  ports: '',
})
const resources: DockerResources = {
  images: [
    { id: 'unused-image', name: 'node:24', size: '1GB', containers: 0 },
    { id: 'used-image', name: 'postgres:17', size: '2GB', containers: 1 },
    { id: 'unknown-image', name: 'unknown', size: 'N/A', containers: null },
  ],
  volumes: [
    { name: 'unused-data', driver: 'local', size: '2GB', containers: 0 },
    { name: 'attached-data', driver: 'local', size: '4GB', containers: 1 },
    { name: 'unknown-data', driver: 'remote', size: 'N/A', containers: null },
  ],
}

describe('Docker cleanup', () => {
  it('excludes active containers and unknown or referenced storage from cleanup', () => {
    const states = [
      'running',
      'paused',
      'restarting',
      'removing',
      'unknown',
      'created',
      'exited',
      'dead',
    ]
    expect(states.filter(canDeleteContainer)).toEqual(['created', 'exited', 'dead'])
    const candidates = cleanupCandidates(states.map(container), resources)
    expect(candidates.map(({ kind, id }) => [kind, id])).toEqual([
      ['container', 'created'],
      ['container', 'exited'],
      ['container', 'dead'],
      ['image', 'unused-image'],
      ['volume', 'unused-data'],
    ])
  })

  it('keeps reviewed targets fixed even if inventory subsequently changes', () => {
    const inventory = structuredClone(resources)
    const reviewed = cleanupCandidates([container('exited')], inventory)
    inventory.images.push({ id: 'arrived-later', name: 'new:latest', size: '1GB', containers: 0 })
    inventory.volumes[0].name = 'different-data'
    expect(reviewed.map((item) => item.id)).toEqual(['exited', 'unused-image', 'unused-data'])
    expect(cleanupCandidates([container('exited')])).toHaveLength(1)
  })

  it('sends only explicitly selected targets to the reviewed context and preserves partial results', async () => {
    const response = {
      removed: [{ kind: 'container', id: 'exited' }],
      failed: [{ target: { kind: 'volume', id: 'unused-data' }, message: 'Still in use' }],
    }
    const invoke = vi.fn().mockResolvedValueOnce(resources).mockResolvedValueOnce(response)
    const service = createDockerServices(invoke, true)
    expect(await service.resources('colima')).toBe(resources)
    expect(
      await service.remove('colima', [
        { kind: 'container', id: 'exited' },
        { kind: 'volume', id: 'unused-data' },
      ]),
    ).toBe(response)
    expect(invoke.mock.calls).toEqual([
      ['docker_resources', { context: 'colima' }],
      [
        'docker_remove',
        {
          context: 'colima',
          targets: [
            { kind: 'container', id: 'exited' },
            { kind: 'volume', id: 'unused-data' },
          ],
        },
      ],
    ])
  })
})
