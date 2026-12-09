import { describe, expect, it } from 'vitest'
import { assistantHealth } from '../apps/desktop/src/renderer/src/assistant-status'

const status = (
  auth: 'signedIn' | 'signedOut' | 'unknown' | 'unchecked' | 'noKey',
  installed = true,
) => ({ installed, auth, version: null })

describe('assistant status', () => {
  it('reports a missing or signed-out Codex CLI', () => {
    expect(assistantHealth('codex', status('unchecked', false), false)).toMatchObject({
      label: 'Codex CLI not found',
      tone: 'problem',
    })
    expect(assistantHealth('codex', status('signedOut'), false).help).toContain('codex login')
  })

  it('describes Claude by its API key, not a CLI', () => {
    expect(assistantHealth('claude', status('noKey'), false).label).toBe('No API key')
    expect(assistantHealth('claude', status('signedOut'), false).label).toBe('API key rejected')
  })

  it('only reports ready after a successful check', () => {
    for (const result of [
      assistantHealth('codex', undefined, false),
      assistantHealth('codex', status('signedIn'), true),
      assistantHealth('claude', status('unknown'), false),
    ])
      expect(result.tone).toBe('neutral')
    expect(assistantHealth('claude', status('signedIn'), false).tone).toBe('ready')
  })
})
