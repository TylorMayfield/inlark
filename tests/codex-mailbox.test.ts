import { describe, expect, it, vi } from 'vitest'
import { collectCodexMail, codexLocalDate } from '../apps/desktop/src/renderer/src/codex-mailbox'
import type { NativeBody, NativeList } from '../apps/desktop/src/renderer/src/native-mail/contracts'

const email = (id = 'bee-1', date = '2026-12-05T16:05:00Z'): NativeBody => ({
  id,
  threadId: id,
  subject: 'A new update from Bee',
  from: [{ name: 'The Bee Team', email: 'hello@example.test' }],
  receivedAt: date,
  hasAttachment: true,
  textBody: 'Your Bee update is ready.\nSee what changed.',
  attachments: [
    { id: 'secret-attachment', filename: 'private.pdf', contentType: 'application/pdf' },
  ],
})
function fixture(page: NativeList = { position: 0, total: 1, emails: [email()] }) {
  const client = {
    query: vi.fn().mockResolvedValue(page),
    message: vi.fn().mockImplementation(async (_account, id) => email(id)),
  }
  return {
    client,
    provider: 'gmail' as const,
    accountId: 'active-account',
    account: 'alex@example.test',
    mailboxId: 'all',
    folder: 'All Mail',
    isCurrent: () => true,
  }
}
const plan = { query: 'from:("Bee Team")', after: '2026-12-05', before: '2026-12-06' }

describe('Codex mailbox reference collection', () => {
  it('searches the active account with local date boundaries and reads full message text', async () => {
    const scope = fixture()
    const result = await collectCodexMail(scope, plan)
    const after = new Date(2026, 11, 5).getTime() / 1000
    const before = new Date(2026, 11, 6).getTime() / 1000
    expect(scope.client.query).toHaveBeenCalledWith(
      'active-account',
      'all',
      0,
      6,
      `from:("Bee Team") after:${after} before:${before}`,
    )
    expect(scope.client.message).toHaveBeenCalledWith('active-account', 'bee-1')
    expect(result.context.emails[0]).toEqual({
      email: {
        subject: 'A new update from Bee',
        from: 'The Bee Team <hello@example.test>',
        text: 'Your Bee update is ready.\nSee what changed.',
        truncated: false,
      },
      receivedAt: '2026-12-05T16:05:00Z',
    })
    expect(JSON.stringify(result.context)).not.toMatch(
      /secret-attachment|private.pdf|bee-1|active-account/,
    )
    expect(result.sources[0].id).toBe('bee-1')
    expect(result.context.truncated).toBe(false)
  })

  it('bounds body reads and reports incomplete coverage and failed reads', async () => {
    const scope = fixture({
      position: 0,
      total: 20,
      emails: Array.from({ length: 6 }, (_, index) => email(String(index))),
    })
    scope.client.message
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockImplementation(async (_account, id) => ({ ...email(id), textBody: 'a'.repeat(13_000) }))
    const result = await collectCodexMail(scope, { query: '', after: null, before: null })
    expect(scope.client.message).toHaveBeenCalledTimes(5)
    expect(result.context.emails).toHaveLength(4)
    expect(result.context.unavailable).toBe(1)
    expect(result.context.truncated).toBe(true)
    expect(result.context.emails[0].email.text).toHaveLength(12_000)
    expect(result.sources.map((source) => source.id)).toEqual(['1', '2', '3', '4'])
  })

  it('uses plain text on JMAP, applies dates locally and reports the bounded search', async () => {
    const scope = {
      ...fixture({
        position: 0,
        total: 50,
        emails: [email('outside', '2026-12-02T12:00:00Z'), email('today')],
      }),
      provider: 'jmap' as const,
    }
    const result = await collectCodexMail(scope, { ...plan, query: 'Bee Team' })
    expect(scope.client.query).toHaveBeenCalledWith('active-account', 'all', 0, 30, 'Bee Team')
    expect(scope.client.message).toHaveBeenCalledTimes(1)
    expect(scope.client.message).toHaveBeenCalledWith('active-account', 'today')
    expect(result.context.matched).toBeNull()
    expect(result.context.truncated).toBe(true)
  })

  it('never reads bodies or exposes results after changing the account', async () => {
    let current = true
    const scope = { ...fixture(), isCurrent: () => current }
    scope.client.query.mockImplementationOnce(async () => {
      current = false
      return { position: 0, total: 1, emails: [email()] }
    })
    await expect(collectCodexMail(scope, plan)).rejects.toThrow('account changed')
    expect(scope.client.message).not.toHaveBeenCalled()
    current = true
    scope.client.message.mockImplementationOnce(async () => {
      current = false
      return email()
    })
    await expect(collectCodexMail(scope, plan)).rejects.toThrow('account changed')
  })

  it('keeps empty results distinct from unavailable matching messages', async () => {
    const scope = fixture({ position: 0, total: 0, emails: [] })
    const result = await collectCodexMail(scope, plan)
    expect(result.context).toMatchObject({
      emails: [],
      matched: 0,
      unavailable: 0,
      truncated: false,
    })
    expect(scope.client.message).not.toHaveBeenCalled()
    scope.client.query.mockResolvedValueOnce({ position: 0, emails: [] })
    expect((await collectCodexMail(scope, plan)).context.truncated).toBe(false)
  })

  it('reports incomplete email coverage for grouped Gmail conversations', async () => {
    const scope = fixture({ position: 0, total: 1, emails: [{ ...email(), threadSize: 3 }] })
    expect((await collectCodexMail(scope, plan)).context.truncated).toBe(true)
  })

  it('rejects malformed search terms and dates before touching the account', async () => {
    const scope = fixture()
    for (const invalid of [
      { ...plan, query: 'Bee\r\nINJECT' },
      { ...plan, query: 'é'.repeat(201) },
      { ...plan, after: '2026-02-30' },
      { ...plan, before: '2026-12-04' },
    ])
      await expect(collectCodexMail(scope, invalid)).rejects.toThrow()
    expect(scope.client.query).not.toHaveBeenCalled()
    expect(codexLocalDate(new Date(2026, 0, 2, 23, 59))).toBe('2026-01-02')
  })
})
