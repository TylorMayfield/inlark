import { describe, expect, it, vi } from 'vitest'
import {
  chooseFolder,
  nativeGmail,
  nativeJmap,
  normalizeGmailPassword,
  parseRecipients,
  sendStatus,
  type NativeFolder,
} from '../apps/desktop/src/renderer/src/jmap-native'

describe('native JMAP renderer contract', () => {
  it('calls only the named IPC operations with expected camel-case inputs', async () => {
    const invoke = vi.fn(
      async <T>(_command: string, _args?: Record<string, unknown>) => undefined as T,
    )
    const client = nativeJmap(invoke)
    await client.connect({
      serverUrl: 'https://mail.example.test/jmap/session',
      username: '',
      authMode: 'bearer',
      password: 'synthetic-test-token',
    })
    await client.mailboxes('one')
    await client.query('one', 'inbox', 30, 30, 'Hello')
    await client.message('one', 'message')
    await client.identities('one')
    await client.send('one', 'identity', [{ email: 'test@example.test' }], 'Hi', 'Body')
    await client.disconnect()
    expect(invoke.mock.calls.map((call) => call[0])).toEqual([
      'jmap_connect',
      'jmap_mailboxes',
      'jmap_email_query',
      'jmap_email_get',
      'jmap_identities',
      'jmap_send',
      'jmap_disconnect',
    ])
    expect(invoke).toHaveBeenCalledWith('jmap_email_query', {
      accountId: 'one',
      mailboxId: 'inbox',
      position: 30,
      limit: 30,
      searchText: 'Hello',
    })
    expect(invoke).toHaveBeenCalledWith('jmap_send', {
      accountId: 'one',
      identityId: 'identity',
      to: [{ email: 'test@example.test' }],
      subject: 'Hi',
      textBody: 'Body',
    })
  })

  it('sends Gmail app passwords only through the fixed provider IPC', async () => {
    const invoke = vi.fn(
      async <T>(_command: string, _args?: Record<string, unknown>) => undefined as T,
    )
    const client = nativeGmail(invoke)
    const password = normalizeGmailPassword('abcd efgh ijkl mnop')
    expect(password).toBe('abcdefghijklmnop')
    expect(normalizeGmailPassword('short')).toBeNull()
    expect(normalizeGmailPassword('abcdefghijklmn<>')).toBeNull()
    await client.connect({
      serverUrl: '',
      username: 'test@example.test',
      password: password!,
      authMode: 'basic',
    })
    expect(invoke).toHaveBeenCalledExactlyOnceWith('gmail_connect', {
      username: 'test@example.test',
      password: 'abcdefghijklmnop',
    })
  })

  it('requires explicit valid recipients and deduplicates without changing their exact casing', () => {
    expect(parseRecipients('x@example.test, y@example.test; x@example.test')).toEqual([
      { email: 'x@example.test' },
      { email: 'y@example.test' },
    ])
    for (const value of [
      '',
      'someone',
      'name <x@example.test>',
      'x@example.test,',
      'x@a\r\nBcc: y@example.test',
    ])
      expect(parseRecipients(value)).toBeNull()
  })

  it('finds inbox by its role, respecting an explicit current selection', () => {
    const folders = [
      { id: 'arch', role: 'archive' },
      { id: 'mail', role: 'inbox' },
    ] as NativeFolder[]
    expect(chooseFolder(folders, 'arch')).toBe('arch')
    expect(chooseFolder(folders, 'unavailable')).toBe('mail')
    expect(chooseFolder([], '')).toBe('')
  })

  it('distinguishes acceptance, failed filing, rejection, and uncertainty without telling a user to retry', () => {
    expect(sendStatus({ status: 'submitted', emailId: 'a', sentCopy: 'filed' })).toMatch(
      /filed in Sent/,
    )
    expect(sendStatus({ status: 'submitted', emailId: 'a', sentCopy: 'unknown' })).toMatch(
      /could not be confirmed/,
    )
    expect(sendStatus({ status: 'rejected', reason: 'test' })).toMatch(/still here/)
    expect(sendStatus({ status: 'uncertain', reason: 'test' })).toMatch(/Check Sent or Outbox/)
  })
})
