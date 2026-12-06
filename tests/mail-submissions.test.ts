import {
  ProviderError,
  type Account,
  type AppEvent,
  type Draft,
  type OutgoingMessage,
} from '../packages/core/src'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MailSubmissionService } from '../apps/desktop/src/main/mail-submissions'
import type { SubmissionJournal } from '../apps/desktop/src/main/submission-state'
import type { SubmissionStorage } from '../apps/desktop/src/main/submission-storage'
import type { SubmissionTransport } from '../apps/desktop/src/main/submission-transport'

const account: Account = {
  id: 'account',
  connectionId: 'connection',
  remoteId: 'remote',
  name: 'Personal',
  email: 'me@example.org',
  color: '#fff',
  status: 'connected',
}
const draft: Draft = {
  id: 'fb4c0a00-254f-4fb1-965e-96d56ca9ef17',
  accountId: account.id,
  identityId: 'identity',
  to: [{ name: 'Alex', email: 'alex@example.org' }],
  cc: [],
  bcc: [],
  subject: 'Hello',
  html: '<p>Keep this safe</p>',
  text: 'Keep this safe',
  attachments: [],
  updatedAt: '2026-09-23T10:00:00.000Z',
  status: 'local',
}

async function fixture(initial: SubmissionJournal[] = [], content: Draft = draft) {
  let records = structuredClone(initial)
  const drafts = new Map([[content.id, structuredClone(content)]])
  const files = new Map<string, Uint8Array>()
  const events: AppEvent[] = []
  const busy = new Set<string>()
  const storage = {
    load: vi.fn(async () => structuredClone(records)),
    save: vi.fn(async (journals: SubmissionJournal[]) => {
      records = structuredClone(journals)
    }),
    writeMime: vi.fn(async (id: string, bytes: Uint8Array) => {
      files.set(id, bytes.slice())
    }),
    removeMime: vi.fn(async (id: string) => {
      files.delete(id)
    }),
    outgoingMessage: vi.fn(async (journal: SubmissionJournal): Promise<OutgoingMessage> => ({
      messageId: journal.messageId || journal.draftId + '@inlark.local',
      envelope: journal.envelope || { from: account.email, to: draft.to.map((a) => a.email) },
      mime: files.get(journal.draftId),
      emailId: journal.emailId,
    })),
  } satisfies SubmissionStorage
  const file = vi.fn(async (): Promise<'filed'> => 'filed')
  const prepare = vi.fn(async (content: Draft, messageId: string) => ({
    draft: content,
    outgoing: {
      messageId,
      envelope: { from: account.email, to: content.to.map((a) => a.email) },
      mime: new TextEncoder().encode(content.text),
    },
  }))
  const transport = {
    session: vi.fn(() => ({
      account,
      clientSentCopy: true,
      prepare,
      removePreviousDraft: vi.fn(async () => {}),
    })),
    submit: vi.fn(async () => ({
      accepted: ['alex@example.org'],
      rejected: [] as { email: string; reason: string }[],
    })),
    sentCopy: vi.fn(() => file),
    submissionExists: vi.fn(async () => false),
  } satisfies SubmissionTransport
  const ports = {
    drafts: {
      get: (id: string) => drafts.get(id),
      set: (content: Draft) => {
        drafts.set(content.id, content)
      },
      save: vi.fn(async (content: Draft) => {
        drafts.set(content.id, content)
        return content
      }),
      persist: vi.fn(async () => {}),
      complete: vi.fn(async (content: Draft) => {
        drafts.set(content.id, { ...content, status: 'sent', html: '', text: '', attachments: [] })
      }),
      requireProtected: vi.fn((_content: Draft) => {}),
      addRecovery: vi.fn((content: Draft) => {
        drafts.set(content.id, content)
      }),
    },
    busy,
    transport,
    locking: () => false,
    undoSeconds: () => 10,
    accepted: vi.fn(),
    changed: vi.fn(),
    emit: (event: AppEvent) => {
      events.push(event)
    },
    log: vi.fn(),
  }
  const service = new MailSubmissionService(storage, ports)
  await service.init()
  return {
    service,
    ports,
    storage,
    transport,
    file,
    prepare,
    busy,
    drafts,
    files,
    events,
    records: () => records,
  }
}

afterEach(() => vi.useRealTimers())

describe('submission lifecycle through injected ports', () => {
  it('persists evidence before delivery and acceptance before filing', async () => {
    const f = await fixture()
    f.transport.submit.mockImplementationOnce(async () => {
      expect(f.records()[0]).toMatchObject({ state: 'submitting', mime: true, sentCopy: 'pending' })
      expect(f.files.get(draft.id)).toEqual(new TextEncoder().encode(draft.text))
      expect(f.drafts.get(draft.id)?.status).toBe('sending')
      expect(f.busy.has(draft.id)).toBe(true)
      return { accepted: ['alex@example.org'], rejected: [] }
    })
    f.file.mockImplementationOnce(async () => {
      expect(f.records()[0]).toMatchObject({
        state: 'sent',
        sentCopy: 'appending',
        accepted: ['alex@example.org'],
      })
      return 'filed'
    })
    expect(await f.service.send(draft)).toMatchObject({ status: 'sent', sentCopy: 'filed' })
    expect(f.transport.submit).toHaveBeenCalledTimes(1)
    expect(f.drafts.get(draft.id)?.text).toBe('')
    expect(f.files.has(draft.id)).toBe(false)
    expect(f.busy.size).toBe(0)
  })

  it('preserves the draft and sends nothing when evidence cannot be saved', async () => {
    const f = await fixture()
    f.storage.save.mockRejectedValueOnce(new Error('Disk full'))
    await expect(f.service.send(draft)).rejects.toThrow('Disk full')
    expect(f.transport.submit).not.toHaveBeenCalled()
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.drafts.get(draft.id)).toMatchObject({ text: draft.text, status: 'error' })
    expect(f.busy.size).toBe(0)
  })

  it('checks an ambiguous attempt without resending it, even with stale renderer content', async () => {
    const f = await fixture()
    f.transport.submit.mockRejectedValueOnce(new Error('Response lost'))
    expect(await f.service.send(draft)).toMatchObject({ status: 'uncertain' })
    expect(await f.service.send({ ...draft, text: 'Stale edit' })).toMatchObject({
      status: 'uncertain',
    })
    expect(f.drafts.get(draft.id)?.text).toBe(draft.text)
    expect(f.transport.submit).toHaveBeenCalledTimes(1)
    f.transport.submissionExists.mockResolvedValueOnce(true)
    expect(await f.service.reconcile(draft.id)).toMatchObject({ status: 'sent' })
    expect(f.transport.submit).toHaveBeenCalledTimes(1)
    expect(f.drafts.get(draft.id)?.text).toBe('')
  })

  it('retries an ambiguous Sent filing without submitting to recipients again', async () => {
    const f = await fixture()
    f.file.mockRejectedValueOnce(new ProviderError('filingUncertain', 'Response lost'))
    expect(await f.service.send(draft)).toMatchObject({ status: 'sent', sentCopy: 'pending' })
    expect(f.files.has(draft.id)).toBe(true)
    expect(await f.service.submissions()).toMatchObject([{ state: 'sent', sentCopy: 'uncertain' }])
    await f.service.retrySentCopy(draft.id)
    expect(f.transport.submit).toHaveBeenCalledTimes(1)
    expect(f.file).toHaveBeenCalledTimes(2)
    expect(f.files.has(draft.id)).toBe(false)
    expect(await f.service.submissions()).toEqual([])
  })

  it('keeps a held server draft immutable and returns its original linkage on undo', async () => {
    vi.useFakeTimers()
    const linked: Draft = {
      ...draft,
      serverId: 'server-draft',
      serverFingerprint: 'fingerprint',
      status: 'synced',
    }
    const f = await fixture([], linked)
    await f.service.holdSend(linked)
    expect(f.busy.has(draft.id)).toBe(true)
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.transport.submit).not.toHaveBeenCalled()
    expect(await f.service.cancelSend(draft.id)).toMatchObject({
      serverId: 'server-draft',
      status: 'synced',
      text: draft.text,
    })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(f.transport.submit).not.toHaveBeenCalled()
    expect(f.busy.size).toBe(0)
    f.service.dispose()
  })

  it.each([
    ['preparing', 'local', undefined],
    ['held', 'local', 'unsent'],
    ['submitting', 'uncertain', 'uncertain'],
    ['sent', 'sent', 'sent'],
  ] as const)(
    'recovers interrupted %s attempts without network submission',
    async (state, status, journalState) => {
      const f = await fixture([
        { draftId: draft.id, accountId: account.id, state, at: draft.updatedAt },
      ])
      expect(f.drafts.get(draft.id)?.status).toBe(status)
      expect(f.service.state(draft.id)?.state).toBe(journalState)
      expect(f.transport.submit).not.toHaveBeenCalled()
      expect(f.prepare).not.toHaveBeenCalled()
    },
  )

  it('requires access to protected content before recovering only refused recipients', async () => {
    const protectedDraft: Draft = {
      ...draft,
      encryption: 'encrypt',
      cc: [{ name: 'Sam', email: 'sam@example.org' }],
    }
    const f = await fixture([], protectedDraft)
    f.transport.submit.mockResolvedValueOnce({
      accepted: ['alex@example.org'],
      rejected: [{ email: 'SAM@example.org', reason: 'Refused' }],
    })
    expect(await f.service.send(protectedDraft)).toMatchObject({ status: 'partial' })
    f.ports.drafts.requireProtected.mockImplementationOnce(() => {
      throw new Error('Unlock first')
    })
    await expect(f.service.recoverRejected(draft.id)).rejects.toThrow('Unlock first')
    expect(f.ports.drafts.addRecovery).not.toHaveBeenCalled()
    const recovery = await f.service.recoverRejected(draft.id)
    expect(recovery).toMatchObject({
      to: [],
      cc: protectedDraft.cc,
      encryption: 'encrypt',
      text: draft.text,
      status: 'local',
    })
    expect(recovery.id).not.toBe(draft.id)
    expect(f.ports.drafts.addRecovery).toHaveBeenCalledWith(recovery)
    expect(f.drafts.get(draft.id)?.text).toBe('')
    expect(await f.service.submissions()).toEqual([])
  })
})
