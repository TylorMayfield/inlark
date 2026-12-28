import { describe, expect, it } from 'vitest'
import {
  assistantSetup,
  assistantSummary,
  type AssistantStatus,
} from '../apps/desktop/src/renderer/src/assistant-status'

const status = (auth: AssistantStatus['auth'], installed = true): AssistantStatus => ({
  installed,
  auth,
  version: 'codex-cli 0.172.0',
})

describe('assistant setup', () => {
  it('reports a missing or signed-out Codex CLI', () => {
    const [cli, signIn] = assistantSetup('codex', status('unchecked', false))
    expect(cli).toMatchObject({ value: 'Not found', tone: 'problem' })
    expect(signIn.tone).toBe('neutral')
    const [, signedOut] = assistantSetup('codex', status('signedOut'))
    expect(signedOut.help).toContain('codex login')
  })

  it('shows the Codex version without its prefix', () => {
    expect(assistantSetup('codex', status('signedIn'))[0].value).toBe('0.172.0')
  })

  it('checks Claude by its API key alone', () => {
    const items = assistantSetup('claude', status('noKey'))
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ value: 'Not added', tone: 'problem' })
    expect(assistantSetup('claude', status('signedOut'))[0].value).toBe('Rejected')
  })

  it('is only ready after every piece checks out', () => {
    const ready = assistantSetup('claude', status('signedIn'))
    expect(assistantSummary(true, ready, false)).toEqual({ label: 'Ready', tone: 'ready' })
    expect(assistantSummary(false, ready, false).label).toBe('Off')
    expect(assistantSummary(true, assistantSetup('codex', undefined), false).tone).toBe('neutral')
    expect(assistantSummary(true, assistantSetup('claude', status('unknown')), false).label).toBe(
      'Not verified',
    )
  })
})
