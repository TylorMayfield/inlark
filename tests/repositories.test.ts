import { describe, expect, it, vi } from 'vitest'
import {
  parseRepositoryReference,
  repositoryKey,
  repositoryWebUrl,
  repositoryReference,
  type GitHubConnection,
} from '@inlark/core'
import { createRepositoryServices } from '../apps/desktop/src/renderer/src/repositories/services'

describe('repository references', () => {
  it.each([
    'TylorMayfield/inlark',
    ' https://github.com/TylorMayfield/inlark ',
    'https://github.com/TylorMayfield/inlark.git',
    'https://github.com/TylorMayfield/inlark/',
    'git@github.com:TylorMayfield/inlark.git',
  ])('accepts a GitHub repository reference: %s', (value) => {
    expect(parseRepositoryReference(value)).toEqual({
      provider: 'github',
      owner: 'TylorMayfield',
      name: 'inlark',
    })
  })

  it.each([
    '',
    'owner',
    'owner/repo/issues/12',
    'owner/..',
    '../repo',
    'owner/repo?access_token=secret',
    'https://github.com/owner/repo#readme',
    'https://github.com/owner/repo?tab=readme',
    'https://github.com.evil.test/owner/repo',
    'https://token@github.com/owner/repo',
    'http://github.com/owner/repo',
    'https://github.com:8443/owner/repo',
    'https://github.com/owner/repo%2Fissues',
    'file:///owner/repo',
    'git@evil.test:owner/repo.git',
    '-owner/repo',
  ])('rejects unsafe or non-repository targets: %s', (value) => {
    expect(parseRepositoryReference(value)).toBeUndefined()
  })

  it('uses case-insensitive provider keys and canonical browser URLs', () => {
    const repository = parseRepositoryReference('TylorMayfield/inlark')!
    expect(repositoryKey(repository)).toBe('github:tylormayfield/inlark')
    expect(repositoryKey({ ...repository, owner: 'tylormayfield' })).toBe(repositoryKey(repository))
    expect(repositoryWebUrl(repository)).toBe('https://github.com/TylorMayfield/inlark')
  })
})

describe('repository service boundary', () => {
  it('sends only identity when a full repository is selected from the picker', async () => {
    const repository = {
      provider: 'github' as const,
      id: '1234',
      owner: 'owner',
      name: 'repo',
      archived: false,
      private: false,
      description: 'Display only',
      defaultBranch: 'main',
    }
    const reference = { provider: 'github', owner: 'owner', name: 'repo' }
    expect(repositoryReference(repository)).toEqual(reference)
    const invoke = vi.fn(async <T>() => repository as T)
    await createRepositoryServices(invoke, true).get(repository)
    expect(invoke.mock.calls).toEqual([['github_repository', { reference }]])
  })
  it('injects transports, forwards pagination and keeps sign-in separate from mail', async () => {
    const connection: GitHubConnection = { id: '123', login: 'owner', name: null }
    const invoke = vi.fn(
      async <T>(command: string) =>
        (command === 'github_connect' ? connection : { repositories: [], nextPage: null }) as T,
    )
    const services = createRepositoryServices(invoke, true)
    const token = 'github_pat_fixture_token'
    const result = await services.connect(token)
    expect(result).toEqual(connection)
    expect(result).not.toHaveProperty('token')
    await services.list(2)
    await services.get({ provider: 'github', owner: 'owner', name: 'repo' })
    await services.disconnect()
    expect(invoke.mock.calls).toEqual([
      ['github_connect', { token }],
      ['github_repositories', { page: 2 }],
      ['github_repository', { reference: { provider: 'github', owner: 'owner', name: 'repo' } }],
      ['github_disconnect'],
    ])
    expect(createRepositoryServices(invoke, false).available).toBe(false)
  })
})
