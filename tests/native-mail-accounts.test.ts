import { describe, expect, it, vi } from 'vitest'
import type { NativeSession } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import {
  mergeMailSession,
  removeMailAccount,
} from '../apps/desktop/src/renderer/src/native-mail/accounts/sessions'
import { createNativeMailServices } from '../apps/desktop/src/renderer/src/native-mail/services'

const session = (id: string): NativeSession => ({
  primaryAccountId: id,
  accounts: [{ id, name: `${id}@example.test`, isReadOnly: false }],
})

describe('native mail accounts', () => {
  it('keeps Gmail and JMAP accounts when adding or reconnecting a mailbox', () => {
    const personal = mergeMailSession(null, session('personal'), 'gmail')
    const work = mergeMailSession(personal, session('work'), 'jmap')
    const another = mergeMailSession(work, session('another'), 'gmail')
    const reconnected = mergeMailSession(
      another,
      {
        ...session('personal'),
        accounts: [{ ...session('personal').accounts[0]!, name: 'Updated personal' }],
      },
      'gmail',
    )
    expect(reconnected.accounts).toEqual([
      { id: 'personal', name: 'Updated personal', isReadOnly: false, provider: 'gmail' },
      { ...session('work').accounts[0], provider: 'jmap' },
      { ...session('another').accounts[0], provider: 'gmail' },
    ])
    expect(reconnected.primaryAccountId).toBe('personal')
    expect(personal.accounts[0]?.name).toBe('personal@example.test')
  })

  it('removes one account and keeps a valid landing account until the last disconnect', () => {
    const both = mergeMailSession(
      mergeMailSession(null, session('personal'), 'gmail'),
      session('work'),
      'jmap',
    )
    const remaining = removeMailAccount(both, 'personal')!
    expect(remaining.primaryAccountId).toBe('work')
    expect(remaining.accounts).toHaveLength(1)
    expect(removeMailAccount(remaining, 'work')).toBeNull()
    expect(removeMailAccount(both, 'work')?.primaryAccountId).toBe('personal')
  })

  it('scopes disconnect commands to the selected account and provider', async () => {
    const transport = vi.fn(async <T>() => undefined as T)
    const services = createNativeMailServices(transport)
    await services.gmail.disconnect('personal')
    await services.jmap.disconnect('work')
    expect(transport.mock.calls).toEqual([
      ['gmail_disconnect', { accountId: 'personal' }],
      ['jmap_disconnect', { accountId: 'work' }],
    ])
  })
})
