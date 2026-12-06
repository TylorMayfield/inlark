import {
  ProviderError,
  defaultSettings,
  friendlyError,
  sendDraftSchema,
  type Account,
  type Address,
  type AppEvent,
  type Draft,
  type HeldSend,
  type OutgoingMessage,
  type SendResult,
  type SubmissionSummary,
} from '@inlark/core'
import { randomUUID } from 'node:crypto'
import {
  definiteSubmissionCodes,
  draftErrorKind as errorKind,
  messageIdFor,
  rejectedAddresses,
  resendable,
  sendResult,
  type SubmissionJournal as Journal,
} from './submission-state'
import type { SubmissionStorage } from './submission-storage'
import type { SubmissionTransport } from './submission-transport'

export interface SubmissionDrafts {
  get: (id: string) => Draft | undefined
  set: (draft: Draft) => void
  save: (draft: Draft) => Promise<Draft>
  persist: () => Promise<void>
  complete: (draft: Draft) => Promise<void>
  requireProtected: (draft: Draft) => void
  addRecovery: (draft: Draft) => void
}
interface SubmissionPorts {
  drafts: SubmissionDrafts
  /** Shared with server-draft sync and vault locking; a held send keeps this lease. */
  busy: Pick<Set<string>, 'has' | 'add' | 'delete'>
  transport: SubmissionTransport
  locking: () => boolean
  undoSeconds: () => number | undefined
  accepted: (account: Account) => void
  changed: (accountId: string) => void
  emit: (event: AppEvent) => void
  log: (event: string, state?: string) => void
}
const hasContent = (draft: Draft) => !!(draft.text || draft.html || draft.attachments.length)

/** Owns durable send attempts, undo windows, acceptance, filing and recovery. */
export class MailSubmissionService {
  private journals = new Map<string, Journal>()
  private holds = new Map<string, ReturnType<typeof setTimeout>>()
  private heldStatus = new Map<string, Draft['status']>()
  private filing = new Set<string>()
  constructor(
    private storage: SubmissionStorage,
    private ports: SubmissionPorts,
  ) {}

  state(id: string) {
    const journal = this.journals.get(id)
    return journal && { state: journal.state, dismissed: journal.dismissed }
  }
  diagnostics() {
    return [...this.journals.values()].map(({ state, sentCopy }) => ({ state, sentCopy }))
  }
  async forgetAccounts(accountIds: ReadonlySet<string>) {
    for (const [key, journal] of this.journals)
      if (accountIds.has(journal.accountId)) {
        this.journals.delete(key)
        await this.storage.removeMime(key)
      }
  }
  async forgetUnsent(id: string) {
    if (this.journals.get(id)?.state !== 'unsent') return
    this.journals.delete(id)
    await this.persist()
  }
  async persist() {
    await this.storage.save([...this.journals.values()])
    this.ports.emit({ type: 'submissions', submissions: this.summaries() })
  }
  async init() {
    this.journals = new Map(
      (await this.storage.load()).map((journal) => [journal.draftId, journal]),
    )
    for (const journal of this.journals.values()) {
      const draft = this.ports.drafts.get(journal.draftId)
      if (journal.state === 'sent' && draft && (draft.status !== 'sent' || hasContent(draft)))
        await this.ports.drafts.complete(draft)
      if (journal.state === 'preparing') {
        // Submission only starts after `submitting` is durable, so nothing left the device.
        this.journals.delete(journal.draftId)
        await this.storage.removeMime(journal.draftId)
        if (draft)
          this.ports.drafts.set({
            ...draft,
            status: 'local',
            error: 'Sending was interrupted before the message left. Review it and send again.',
            errorKind: 'connection',
          })
      }
      if (journal.state === 'held') {
        // inlark closed during the undo window, so nothing left. Say so rather than sending
        // something the user may have meant to stop, possibly long after they wrote it.
        journal.state = 'unsent'
        journal.sendAt = undefined
        if (draft)
          this.ports.drafts.set({
            ...draft,
            status: 'local',
            error: 'inlark closed before this message was sent. Nothing was delivered.',
            errorKind: undefined,
          })
      }
      if (journal.state === 'submitting') {
        journal.state = 'uncertain'
        if (draft)
          this.ports.drafts.set({
            ...draft,
            status: 'uncertain',
            error: 'The app closed during sending. Check delivery before retrying.',
          })
      }
      if (journal.sentCopy === 'appending') journal.sentCopy = 'uncertain'
    }
    await this.ports.drafts.persist()
    await this.persist()
  }
  send = (input: Draft): Promise<SendResult> => this.deliver(input)
  /** Sends a draft once. `held` continues a send whose undo window has just ended. */
  private async deliver(input: Draft, held = false): Promise<SendResult> {
    if (this.ports.locking()) throw new Error('The vault is locking.')
    let draft = sendDraftSchema.parse(input)
    if (!draft.to.length && !draft.cc.length && !draft.bcc.length)
      throw new Error('Add at least one recipient.')
    if (this.ports.busy.has(draft.id))
      throw new Error('This draft is still saving. Try again in a moment.')
    const existing = this.journals.get(draft.id)
    if (existing && !resendable.includes(existing.state) && !(held && existing.state === 'held'))
      return this.reconcile(draft.id)
    draft = sendDraftSchema.parse(await this.ports.drafts.save(draft))
    const session = this.ports.transport.session(draft.accountId)
    const { account } = session
    this.ports.busy.add(draft.id)
    const journal: Journal = {
      draftId: draft.id,
      accountId: draft.accountId,
      subject: draft.subject,
      messageId: session.clientSentCopy
        ? messageIdFor(account, draft.identityId)
        : draft.id + '@inlark.local',
      state: 'preparing',
      at: new Date().toISOString(),
    }
    this.journals.set(draft.id, journal)
    let accepted = false
    // Only set once the durable journal says `submitting` and the network call begins.
    let attempted = false
    let uploaded = draft
    try {
      await this.persist()
      const prepared = await session.prepare(draft, journal.messageId!)
      uploaded = prepared.draft
      const outgoing = prepared.outgoing
      journal.emailId = outgoing.emailId
      journal.envelope = outgoing.envelope
      if (outgoing.mime) {
        await this.storage.writeMime(draft.id, outgoing.mime)
        journal.mime = true
      }
      if (session.clientSentCopy) journal.sentCopy = 'pending'
      // Everything needed to recover must be durable before anything leaves the device.
      journal.state = 'submitting'
      await this.persist()
      this.ports.drafts.set({ ...uploaded, status: 'sending' })
      await this.ports.drafts.persist()
      attempted = true
      const outcome = await this.ports.transport.submit(account.id, outgoing, draft.identityId)
      accepted = true
      this.ports.accepted(account)
      journal.accepted = outcome.accepted
      journal.rejected = outcome.rejected
      journal.state = outcome.rejected.length ? 'partial' : 'sent'
      // Acceptance is recorded before filing or cleanup, which may fail independently.
      await this.persist()
      if (journal.sentCopy) await this.fileSentCopy(journal, outgoing)
      // A partial send keeps its content so the refused recipients can be recovered.
      if (journal.state === 'sent') await this.ports.drafts.complete(uploaded)
      else this.ports.drafts.set({ ...uploaded, status: 'sent' })
      await this.ports.drafts.persist()
      if (draft.serverId && draft.serverId !== journal.emailId)
        await session
          .removePreviousDraft(draft)
          .catch(() => this.ports.log('old-draft-cleanup-failed'))
      this.ports.changed(draft.accountId)
      return sendResult(journal, uploaded)
    } catch (error) {
      if (accepted) {
        this.ports.drafts.set({ ...uploaded, status: 'sent' })
        this.ports.log('sent-local-save-failed')
        return {
          ...sendResult(journal, uploaded),
          message:
            'Message sent. Local status could not be saved; delivery will be reconciled after restart.',
        }
      }
      const ambiguous =
        attempted &&
        !(error instanceof ProviderError && definiteSubmissionCodes.includes(error.code))
      journal.state = ambiguous ? 'uncertain' : 'rejected'
      if (!ambiguous) {
        journal.sentCopy = undefined
        await this.storage.removeMime(draft.id)
        journal.mime = undefined
      }
      await this.persist()
      this.ports.drafts.set({
        ...draft,
        status: ambiguous ? 'uncertain' : 'error',
        error: friendlyError(error),
        errorKind: ambiguous ? undefined : errorKind(error),
      })
      await this.ports.drafts.persist()
      if (ambiguous)
        return {
          status: 'uncertain',
          message:
            'Delivery is not confirmed. Your draft is safe. Check status before trying again.',
        }
      throw error
    } finally {
      this.ports.busy.delete(draft.id)
    }
  }
  private heldList(): HeldSend[] {
    return [...this.journals.values()]
      .filter((j) => j.state === 'held' && this.holds.has(j.draftId))
      .map((j) => ({
        draftId: j.draftId,
        accountId: j.accountId,
        subject: j.subject ?? '',
        sendAt: j.sendAt!,
      }))
  }
  private emitHeld() {
    this.ports.emit({ type: 'held', held: this.heldList() })
  }
  heldSends = async () => this.heldList()
  /**
   * Holds a message for the undo window. Nothing is uploaded or prepared until the window ends,
   * so undoing leaves nothing to clean up on the server.
   */
  holdSend = async (input: Draft): Promise<HeldSend> => {
    if (this.ports.locking()) throw new Error('The vault is locking.')
    let draft = sendDraftSchema.parse(input)
    if (!draft.to.length && !draft.cc.length && !draft.bcc.length)
      throw new Error('Add at least one recipient.')
    if (this.ports.busy.has(draft.id))
      throw new Error('This draft is still saving. Try again in a moment.')
    const existing = this.journals.get(draft.id)
    if (existing && !resendable.includes(existing.state))
      throw new Error('This message was already sent. Check its status in Drafts.')
    draft = sendDraftSchema.parse(await this.ports.drafts.save(draft))
    this.ports.transport.session(draft.accountId)
    if (this.ports.busy.has(draft.id))
      throw new Error('This draft is still saving. Try again in a moment.')
    const seconds = this.ports.undoSeconds() ?? defaultSettings.undoSendSeconds ?? 0
    const now = Date.now()
    const journal: Journal = {
      draftId: draft.id,
      accountId: draft.accountId,
      subject: draft.subject,
      state: 'held',
      sendAt: new Date(now + seconds * 1000).toISOString(),
      at: new Date(now).toISOString(),
    }
    // A held draft counts as busy: autosave can't change it, it can't be deleted, and the
    // vault waits before locking, so the message that leaves is the one the user approved.
    this.ports.busy.add(draft.id)
    this.heldStatus.set(draft.id, draft.status)
    this.journals.set(draft.id, journal)
    this.ports.drafts.set({
      ...draft,
      status: 'sending',
      error: undefined,
      errorKind: undefined,
    })
    try {
      await this.persist()
      await this.ports.drafts.persist()
    } catch (error) {
      this.ports.busy.delete(draft.id)
      this.heldStatus.delete(draft.id)
      if (existing) this.journals.set(draft.id, existing)
      else this.journals.delete(draft.id)
      this.ports.drafts.set(draft)
      throw error
    }
    this.holds.set(
      draft.id,
      setTimeout(() => void this.release(draft.id), seconds * 1000),
    )
    this.emitHeld()
    this.ports.changed(draft.accountId)
    return this.heldList().find((h) => h.draftId === draft.id)!
  }
  /** Ends a message's undo window and sends it. Reports the outcome as an event. */
  private async release(id: string): Promise<void> {
    const timer = this.holds.get(id)
    if (!timer) return
    // From here on the send can't be undone. This part runs before any other call can interleave.
    clearTimeout(timer)
    this.holds.delete(id)
    this.heldStatus.delete(id)
    this.ports.busy.delete(id)
    this.emitHeld()
    const draft = this.ports.drafts.get(id)
    if (!draft || this.journals.get(id)?.state !== 'held') return
    let result: SendResult | undefined
    let error: unknown
    try {
      result = await this.deliver(draft, true)
    } catch (e) {
      error = e
      // Sending stopped before its own record replaced the hold, e.g. the account went offline.
      if (this.journals.get(id)?.state === 'held') {
        this.journals.delete(id)
        this.ports.drafts.set({
          ...draft,
          status: 'error',
          error: friendlyError(e),
          errorKind: errorKind(e),
        })
        await this.persist().catch(() => this.ports.log('held-journal-save-failed'))
        await this.ports.drafts.persist().catch(() => this.ports.log('held-draft-save-failed'))
      }
    }
    this.ports.emit({
      type: 'sendFinished',
      draftId: id,
      accountId: draft.accountId,
      subject: draft.subject,
      ...(result ? { result } : { error: friendlyError(error) }),
    })
  }
  /** Stops a held message before it leaves and hands its draft back for editing. */
  cancelSend = async (id: string): Promise<Draft> => {
    const timer = this.holds.get(id)
    if (!timer) throw new Error('This message has already been sent, so it can’t be undone.')
    clearTimeout(timer)
    this.holds.delete(id)
    this.ports.busy.delete(id)
    if (this.journals.get(id)?.state === 'held') this.journals.delete(id)
    // A draft that was on the server stays linked; anything else is a plain local draft again.
    const draft: Draft = {
      ...this.ports.drafts.get(id)!,
      status: this.heldStatus.get(id) === 'synced' ? 'synced' : 'local',
    }
    this.heldStatus.delete(id)
    this.ports.drafts.set(draft)
    this.emitHeld()
    await this.persist()
    await this.ports.drafts.persist()
    this.ports.changed(draft.accountId)
    return draft
  }
  /** Sends a held message without waiting for the rest of its undo window. */
  sendNow = (id: string) => this.release(id)
  hasHeldSends = () => this.holds.size > 0
  /**
   * Sends every held message now, for quitting: the user meant to send them. Waits at most
   * `timeout`; a send still in flight by then is recovered as unconfirmed on the next start.
   */
  async flushHeldSends(timeout = 10_000) {
    const sends = [...this.holds.keys()].map((id) => this.release(id))
    if (!sends.length) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      Promise.allSettled(sends),
      new Promise((resolve) => (timer = setTimeout(resolve, timeout))),
    ])
    clearTimeout(timer)
  }
  /**
   * Files the Sent copy of an accepted message. Only filing is ever retried: the provider
   * looks for this attempt's Message-ID first, so an earlier unconfirmed append is never
   * duplicated and the message itself is never sent again.
   */
  private async fileSentCopy(journal: Journal, outgoing?: OutgoingMessage) {
    if (!['pending', 'uncertain', 'failed'].includes(journal.sentCopy || '')) return
    if (this.filing.has(journal.draftId)) return
    this.filing.add(journal.draftId)
    try {
      const file = this.ports.transport.sentCopy(journal.accountId)
      if (!file) return
      const message = outgoing?.mime ? outgoing : await this.storage.outgoingMessage(journal)
      journal.sentCopy = 'appending'
      await this.persist()
      try {
        journal.sentCopy = await file(message)
        journal.sentCopyError = undefined
        await this.persist()
        await this.storage.removeMime(journal.draftId)
      } catch (error) {
        journal.sentCopy =
          error instanceof ProviderError && error.code === 'filingUncertain'
            ? 'uncertain'
            : 'failed'
        journal.sentCopyError = friendlyError(error)
        this.ports.log('sent-copy-failed', journal.sentCopy)
        await this.persist()
      }
    } catch {
      this.ports.log('sent-copy-deferred')
    } finally {
      this.filing.delete(journal.draftId)
    }
  }
  async retrySentCopies(accountIds: ReadonlySet<string>) {
    for (const journal of this.journals.values())
      if (
        accountIds.has(journal.accountId) &&
        ['sent', 'partial'].includes(journal.state) &&
        !journal.dismissed
      )
        await this.fileSentCopy(journal)
  }
  reconcile = async (id: string): Promise<SendResult> => {
    const journal = this.journals.get(id)
    if (!journal) throw new Error('No send attempt found.')
    const draft = this.ports.drafts.get(id)
    if (journal.state === 'sent' || journal.state === 'partial') {
      if (journal.state === 'sent' && draft && (draft.status !== 'sent' || hasContent(draft)))
        await this.ports.drafts.complete(draft)
      return {
        ...sendResult(journal, draft),
        message: 'This message has already been sent.',
      }
    }
    if (journal.state === 'uncertain') {
      const message = await this.storage.outgoingMessage(journal).catch(() => undefined)
      // Only server submission records prove delivery. A Sent copy alone does not.
      if (message && (await this.ports.transport.submissionExists(journal.accountId, message))) {
        journal.state = 'sent'
        await this.persist()
        if (draft) await this.ports.drafts.complete(draft)
        this.ports.changed(journal.accountId)
        return { status: 'sent', message: 'Delivery confirmed.', sentCopy: 'filed' }
      }
    }
    return {
      status: 'uncertain',
      message:
        'Delivery is still unconfirmed. Check Sent or the server before creating a replacement message.',
    }
  }
  private summaries(): SubmissionSummary[] {
    return [...this.journals.values()]
      .filter((j) => !j.dismissed)
      .flatMap((j): SubmissionSummary[] => {
        const draft = this.ports.drafts.get(j.draftId)
        const copy: SubmissionSummary['sentCopy'] =
          j.sentCopy === 'pending' || j.sentCopy === 'appending'
            ? 'pending'
            : j.sentCopy === 'uncertain' || j.sentCopy === 'failed'
              ? j.sentCopy
              : undefined
        const base = {
          draftId: j.draftId,
          accountId: j.accountId,
          subject: j.subject ?? draft?.subject ?? '',
          at: j.at,
          ...(copy ? { sentCopy: copy } : {}),
          ...(j.sentCopyError ? { error: j.sentCopyError } : {}),
        }
        if (j.state === 'uncertain') return [{ ...base, state: 'uncertain' }]
        if (j.state === 'unsent')
          return draft && draft.status !== 'sent' ? [{ ...base, state: 'unsent' }] : []
        if (j.state === 'partial')
          return [
            {
              ...base,
              state: 'partial',
              rejected: draft
                ? rejectedAddresses(draft, j)
                : (j.rejected || []).map((r) => ({ name: '', email: r.email })),
            },
          ]
        if (j.state === 'sent' && copy) return [{ ...base, state: 'sent' }]
        return []
      })
  }
  submissions = async () => this.summaries()
  retrySentCopy = async (id: string): Promise<SendResult> => {
    const journal = this.journals.get(id)
    if (!journal || !['sent', 'partial'].includes(journal.state))
      throw new Error('Only a sent message can have its Sent copy filed again.')
    await this.fileSentCopy(journal)
    return sendResult(journal, this.ports.drafts.get(id))
  }
  private copyDraft(source: Draft, patch: Partial<Draft>): Draft {
    return {
      ...source,
      id: randomUUID(),
      serverId: undefined,
      serverFingerprint: undefined,
      status: 'local',
      error: undefined,
      errorKind: undefined,
      updatedAt: new Date().toISOString(),
      ...patch,
    }
  }
  recoverRejected = async (id: string): Promise<Draft> => {
    const journal = this.journals.get(id)
    const draft = this.ports.drafts.get(id)
    if (journal?.state !== 'partial' || journal.dismissed || !draft)
      throw new Error('There are no refused recipients to recover for this message.')
    this.ports.drafts.requireProtected(draft)
    if (this.ports.busy.has(id)) throw new Error('Wait for this draft to finish saving.')
    this.ports.busy.add(id)
    try {
      const refused = new Set(rejectedAddresses(draft, journal).map((a) => a.email.toLowerCase()))
      const only = (list: Address[]) => list.filter((a) => refused.has(a.email.toLowerCase()))
      const recovery = this.copyDraft(draft, {
        to: only(draft.to),
        cc: only(draft.cc),
        bcc: only(draft.bcc),
      })
      this.ports.drafts.addRecovery(recovery)
      journal.dismissed = true
      await this.ports.drafts.complete(draft)
      await this.persist()
      return recovery
    } finally {
      this.ports.busy.delete(id)
    }
  }
  replaceUncertain = async (id: string): Promise<Draft> => {
    const journal = this.journals.get(id)
    const draft = this.ports.drafts.get(id)
    if (journal?.state !== 'uncertain' || !draft)
      throw new Error('Only an unconfirmed message can be replaced.')
    this.ports.drafts.requireProtected(draft)
    if (this.ports.busy.has(id)) throw new Error('Wait for this draft to finish saving.')
    this.ports.busy.add(id)
    try {
      // The unconfirmed record stays, so its evidence remains available for later checks.
      const replacement = this.copyDraft(draft, {})
      this.ports.drafts.addRecovery(replacement)
      await this.ports.drafts.persist()
      return replacement
    } finally {
      this.ports.busy.delete(id)
    }
  }
  dismissSubmission = async (id: string): Promise<void> => {
    const journal = this.journals.get(id)
    if (!journal) return
    // Nothing left for an unsent message, so dismissing only forgets the notice; the draft stays.
    if (journal.state === 'unsent') {
      this.journals.delete(id)
      return this.persist()
    }
    const draft = this.ports.drafts.get(id)
    if (draft && ['partial', 'uncertain'].includes(journal.state))
      this.ports.drafts.requireProtected(draft)
    journal.dismissed = true
    if (journal.sentCopy && journal.sentCopy !== 'filed' && journal.sentCopy !== 'server')
      journal.sentCopy = 'dismissed'
    if (draft && ['partial', 'uncertain'].includes(journal.state))
      await this.ports.drafts.complete(draft)
    await this.storage.removeMime(id)
    journal.mime = undefined
    await this.persist()
  }
  dispose() {
    // Keep the journal: reopening reports interrupted undo windows as not sent.
    for (const timer of this.holds.values()) clearTimeout(timer)
    this.holds.clear()
  }
}
