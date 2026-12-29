import { describe, expect, it, vi } from 'vitest'
import {
  chooseFolder,
  messageGroups,
  nativeGmail,
  nativeGmailDrafts,
  nativeGmailFollowUp,
  nativeGmailSchedule,
  nativeJmap,
  normalizeGmailPassword,
  parseRecipients,
  parseGmailRecipients,
  sendStatus,
  type NativeFolder,
  type NativeMessage,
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

  it('opens Google App Password settings through the registered web-link command', async () => {
    const invoke = vi.fn(async <T>() => undefined as T)
    await nativeGmail(invoke).openAppPasswordSettings!()
    expect(invoke).toHaveBeenCalledExactlyOnceWith('open_mail_link', {
      url: 'https://myaccount.google.com/apppasswords',
    })
  })

  it('restores Gmail without sending credentials through the renderer and supports session-only login', async () => {
    const session = {
      accounts: [{ id: 'gmail-fixture', name: 'fixture@example.test', isReadOnly: false }],
      primaryAccountId: 'gmail-fixture',
    }
    const invoke = vi.fn(async <T>(_name: string, _args?: Record<string, unknown>) => session as T)
    const gmail = nativeGmail(invoke)
    expect(await gmail.restore()).toEqual(session)
    expect(invoke).toHaveBeenCalledExactlyOnceWith('gmail_restore')
    await gmail.connect({
      username: 'fixture@example.test',
      password: 'abcdefghijklmnop',
      serverUrl: '',
      authMode: 'basic',
      remember: false,
    })
    expect(invoke).toHaveBeenLastCalledWith('gmail_connect', {
      username: 'fixture@example.test',
      password: 'abcdefghijklmnop',
      remember: false,
    })
    await gmail.disconnect()
    expect(invoke).toHaveBeenLastCalledWith('gmail_disconnect', undefined)
  })

  it('scopes the local Gmail draft operations to the selected account', async () => {
    const draft = {
      recipient: 'x@example.test',
      cc: 'copy@example.test',
      bcc: 'hidden@example.test',
      subject: 'Hi',
      body: 'Draft',
      submissionPending: false,
    }
    const invoke = vi.fn(
      async <T>(_name: string, _args?: Record<string, unknown>) => undefined as T,
    )
    const drafts = nativeGmailDrafts(invoke)
    await drafts.supported()
    await drafts.list('gmail-test')
    await drafts.load('gmail-test', '')
    await drafts.save('gmail-test', '1a', draft)
    await drafts.clear('gmail-test', '1a', true)
    await drafts.clear('gmail-test', '1a', false, draft)
    expect(invoke.mock.calls).toEqual([
      ['gmail_drafts_supported'],
      ['gmail_draft_list', { accountId: 'gmail-test' }],
      ['gmail_draft_load', { accountId: 'gmail-test', draftId: '' }],
      ['gmail_draft_save', { accountId: 'gmail-test', draftId: '1a', draft }],
      ['gmail_draft_clear', { accountId: 'gmail-test', draftId: '1a', allowPending: true }],
      [
        'gmail_draft_clear',
        { accountId: 'gmail-test', draftId: '1a', allowPending: false, expectedDraft: draft },
      ],
    ])
  })

  it('separates scheduling and Sent lookup from direct submission', async () => {
    const invoke = vi.fn(
      async <T>(_name: string, _args?: Record<string, unknown>) => undefined as T,
    )
    const gmail = nativeGmail(invoke)
    const schedule = nativeGmailSchedule(invoke)
    const to = [{ email: 'to@example.test' }]
    const copies = { cc: [{ email: 'cc@example.test' }], bcc: [{ email: 'bcc@example.test' }] }
    const accountId = 'gmail-test'
    const value = {
      accountId,
      identityId: 'gmail',
      recipients: { to, ...copies },
      subject: 'Subject',
      body: 'Body',
      sendAt: Date.UTC(2026, 11, 4),
    }
    await gmail.send(accountId, 'gmail', to, 'Subject', 'Body', copies)
    await schedule.add(value)
    await schedule.list(accountId)
    await schedule.tick(accountId)
    await schedule.reconcile(accountId, 'id')
    await schedule.cancel(accountId, 'id')
    await schedule.remove(accountId, 'id')
    expect(invoke.mock.calls).toEqual([
      [
        'gmail_send',
        { accountId, identityId: 'gmail', to, subject: 'Subject', textBody: 'Body', ...copies },
      ],
      ['gmail_schedule_add', value],
      ['gmail_schedule_list', { accountId }],
      ['gmail_schedule_tick', { accountId }],
      ['gmail_schedule_reconcile', { accountId, id: 'id' }],
      ['gmail_schedule_cancel', { accountId, id: 'id' }],
      ['gmail_schedule_remove', { accountId, id: 'id' }],
    ])
  })

  it('scopes follow-ups and one-click unsubscribe to a chosen account and message', async () => {
    const invoke = vi.fn(
      async <T>(_name: string, _args?: Record<string, unknown>) => undefined as T,
    )
    const followUp = nativeGmailFollowUp(invoke)
    await followUp.list('account')
    await followUp.add('account', 'message', 3, 'waiting_reply')
    await followUp.resolve('account', 'reminder')
    await followUp.check('account', 'reminder')
    await followUp.dismiss('account', 'reminder')
    await nativeGmail(invoke).unsubscribe('account', 'message', 'list.example.test')
    expect(invoke.mock.calls).toEqual([
      ['gmail_followup_list', { accountId: 'account' }],
      [
        'gmail_followup_add',
        { accountId: 'account', emailId: 'message', days: 3, mode: 'waiting_reply' },
      ],
      ['gmail_followup_resolve', { accountId: 'account', id: 'reminder' }],
      ['gmail_followup_check', { accountId: 'account', id: 'reminder' }],
      ['gmail_followup_dismiss', { accountId: 'account', id: 'reminder' }],
      [
        'gmail_unsubscribe',
        { accountId: 'account', emailId: 'message', expectedHost: 'list.example.test' },
      ],
    ])
  })

  it('routes Gmail archive, read state, attachment and threaded sending separately', async () => {
    const invoke = vi.fn(
      async <T>(_name: string, _args?: Record<string, unknown>) => undefined as T,
    )
    const gmail = nativeGmail(invoke)
    await gmail.archive('account', 'mail')
    await gmail.setRead('account', 'mail', false)
    await gmail.attachment('account', 'mail', 'part')
    const payload = {
      threading: { inReplyTo: '<a@example.test>', references: ['<a@example.test>'] },
      attachments: [{ filename: 'note.txt', contentType: 'text/plain', base64: 'eA==' }],
    }
    await gmail.send(
      'account',
      'gmail',
      [{ email: 'a@example.test' }],
      'Re: A',
      'Response',
      payload,
    )
    expect(invoke.mock.calls).toEqual([
      ['gmail_archive', { accountId: 'account', emailId: 'mail' }],
      ['gmail_set_read', { accountId: 'account', emailId: 'mail', read: false }],
      ['gmail_attachment_get', { accountId: 'account', emailId: 'mail', partId: 'part' }],
      [
        'gmail_send',
        {
          accountId: 'account',
          identityId: 'gmail',
          to: [{ email: 'a@example.test' }],
          subject: 'Re: A',
          textBody: 'Response',
          ...payload,
        },
      ],
    ])
  })

  it('routes inbox quick actions to their chosen row and explicitly scopes grouped actions', async () => {
    const invoke = vi.fn(
      async <T>(_name: string, _args?: Record<string, unknown>) => undefined as T,
    )
    const gmail = nativeGmail(invoke)
    await gmail.setStarred('account', 'hovered-row', true)
    await gmail.trash('account', 'hovered-row')
    await gmail.setRead('account', 'grouped-row', false, true)
    await gmail.setStarred('account', 'grouped-row', false, true)
    await gmail.archive('account', 'grouped-row', true)
    await gmail.trash('account', 'grouped-row', true)
    expect(invoke.mock.calls).toEqual([
      ['gmail_set_starred', { accountId: 'account', emailId: 'hovered-row', starred: true }],
      ['gmail_trash', { accountId: 'account', emailId: 'hovered-row' }],
      [
        'gmail_set_read',
        { accountId: 'account', emailId: 'grouped-row', read: false, conversation: true },
      ],
      [
        'gmail_set_starred',
        { accountId: 'account', emailId: 'grouped-row', starred: false, conversation: true },
      ],
      ['gmail_archive', { accountId: 'account', emailId: 'grouped-row', conversation: true }],
      ['gmail_trash', { accountId: 'account', emailId: 'grouped-row', conversation: true }],
    ])
  })

  it('validates Gmail recipient fields without moving someone from Bcc into To or Cc', () => {
    expect(parseGmailRecipients('a@example.test', 'b@example.test', 'c@example.test')).toEqual({
      value: {
        to: [{ email: 'a@example.test' }],
        cc: [{ email: 'b@example.test' }],
        bcc: [{ email: 'c@example.test' }],
      },
    })
    expect(parseGmailRecipients('a@example.test', '', 'A@example.test')).toHaveProperty('error')
    expect(parseGmailRecipients('a@example.test', 'not an address', '')).toHaveProperty('error')
    expect(
      parseGmailRecipients(
        'a@example.test',
        Array.from({ length: 50 }, (_, n) => `cc${n}@example.test`).join(','),
        '',
      ),
    ).toHaveProperty('error')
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

  it('groups known dates without reordering messages within a bucket or inventing a date', () => {
    const now = new Date(2026, 11, 2, 15)
    const item = (id: string, date?: Date) =>
      ({
        id,
        threadId: id,
        hasAttachment: false,
        receivedAt: date?.toISOString() ?? null,
      }) satisfies NativeMessage
    const messages = [
      item('old', new Date(2026, 10, 30, 16)),
      item('today-1', new Date(2026, 11, 2, 13)),
      item('yesterday', new Date(2026, 11, 1, 18)),
      item('today-2', new Date(2026, 11, 2, 8)),
      item('undated'),
    ]
    expect(
      messageGroups(messages, now).map(([label, rows]) => [label, rows.map((r) => r.id)]),
    ).toEqual([
      ['Today', ['today-1', 'today-2']],
      ['Yesterday', ['yesterday']],
      ['Earlier', ['old']],
      ['Date unavailable', ['undated']],
    ])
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
