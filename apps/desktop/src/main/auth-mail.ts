import {
  isDraft,
  scopeKey,
  type Account,
  type AuthValue,
  type Conversation,
  type MailProvider,
  type Message,
  type Settings,
} from '@inlark/core'
import { selectAuthCandidate, type AuthCandidate } from '../shared/auth-detection'
import type { JsonStore } from './storage'

interface AuthMailPorts {
  settings: () => Pick<Settings, 'autoCopyAuth'>
  disposed: () => boolean
  isCurrent: (account: Account, provider: MailProvider) => boolean
  canReadEncrypted: () => boolean
  readMessage: (provider: MailProvider, account: Account, message: Message) => Promise<Message>
  changed: (accountId: string) => void
  log: (event: string) => void
  clipboard: {
    writeText: (text: string) => void | Promise<void>
    readText: () => string | Promise<string>
  }
  notify: (account: Account, message: Message, title: string, body: string) => void
}
const maxListedAuth = 5000
const sameAuth = (a: AuthValue | null, b: AuthValue | null) =>
  a?.type === b?.type && a?.value === b?.value && a?.action === b?.action

/** Authentication-mail policy and state; platform clipboard and notifications are injected. */
export class AuthMailService {
  private authArrivals = new Map<string, { since: number; seen: Map<string, number> }>()
  private authCopyQueue: Promise<unknown> = Promise.resolve()
  private latestAuthCopy = 0
  private authCorrections = new Map<string, AuthValue | null>()
  private listedAuth = new Map<string, AuthValue | null>()
  constructor(
    private store: Pick<JsonStore, 'read' | 'write'>,
    private ports: AuthMailPorts,
  ) {}

  async init() {
    try {
      this.authCorrections = new Map(
        Object.entries(
          await this.store.read<Record<string, AuthValue | null>>('auth-corrections', {}),
        ),
      )
    } catch {
      this.ports.log('auth-corrections-unreadable')
    }
  }
  since(accountId: string) {
    return this.authArrivals.get(accountId)?.since
  }
  resumeFutureArrivals() {
    for (const baseline of this.authArrivals.values()) baseline.since = Date.now()
  }
  async forgetAccounts(accountIds: Set<string>) {
    for (const id of accountIds) this.authArrivals.delete(id)
    for (const map of [this.authCorrections, this.listedAuth])
      for (const key of map.keys()) if (accountIds.has(JSON.parse(key)[0])) map.delete(key)
    await this.persistAuthCorrections()
  }
  /**
   * The reader sees the whole message, so where it disagrees with what the row showed from the
   * opening text, the row takes the reader's finding from now on.
   */
  async correctListed(accountId: string, messages: Message[]) {
    let changed = false
    for (const message of messages) {
      const key = scopeKey(accountId, message.id)
      if (!this.listedAuth.has(key) || isDraft(message) || message.security?.encrypted) continue
      const found = message.authCandidate ?? null
      if (sameAuth(this.listedAuth.get(key)!, found)) continue
      this.authCorrections.set(key, found)
      this.listedAuth.set(key, found)
      changed = true
    }
    if (!changed) return
    // Never evicted: a row must keep what the reader found. Only rows the opening text got
    // wrong are kept, and a disconnected account's rows are removed with it.
    await this.persistAuthCorrections()
    this.ports.changed(accountId)
  }
  private async persistAuthCorrections() {
    try {
      await this.store.write('auth-corrections', Object.fromEntries(this.authCorrections))
    } catch {
      this.ports.log('auth-corrections-write-failed')
    }
  }
  /** Applies the reader's corrections and remembers what each row shows. */
  list(items: Conversation[]) {
    for (const c of items) {
      if (!c.auth) continue
      const key = scopeKey(c.accountId, c.auth.messageId)
      if (this.authCorrections.has(key)) {
        const corrected = this.authCorrections.get(key)
        c.auth = { messageId: c.auth.messageId, ...(corrected ? { candidate: corrected } : {}) }
      }
      this.listedAuth.delete(key)
      this.listedAuth.set(key, c.auth.candidate ?? null)
    }
    for (const key of this.listedAuth.keys()) {
      if (this.listedAuth.size <= maxListedAuth) break
      this.listedAuth.delete(key)
    }
  }
  candidate(message: Message) {
    if (
      message.keywords.$draft ||
      (message.security &&
        ['locked', 'missingKey', 'integrityFailure'].includes(message.security.state)) ||
      message.security?.signature === 'invalid' ||
      /-----BEGIN PGP MESSAGE-----/.test(message.text || '')
    )
      return undefined
    return selectAuthCandidate(message)
  }
  /** Track message IDs rather than conversation timestamps (which can tie or contain old mail). */
  arrivals(account: Account, messages: Message[], inboxIds: Set<string>) {
    const now = Date.now(),
      cutoff = now - 5 * 60_000
    let baseline = this.authArrivals.get(account.id)
    const initial = !baseline
    if (!baseline) {
      baseline = { since: Math.floor(now / 1000) * 1000, seen: new Map() }
      this.authArrivals.set(account.id, baseline)
    }
    for (const [id, at] of baseline.seen) if (at < cutoff) baseline.seen.delete(id)
    const arrivals: Message[] = []
    for (const message of messages) {
      const at = Date.parse(message.receivedAt)
      if (!Number.isFinite(at) || at < cutoff || at > now + 60_000) continue
      const seen = baseline.seen.has(message.id)
      baseline.seen.set(message.id, at)
      if (
        !initial &&
        !seen &&
        at > baseline.since &&
        !message.keywords.$draft &&
        Object.keys(message.mailboxIds).some((id) => inboxIds.has(id) && message.mailboxIds[id])
      )
        arrivals.push(message)
    }
    return arrivals.sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))
  }
  async copyIncoming(provider: MailProvider, account: Account, arrivals: Message[]) {
    if (this.ports.settings().autoCopyAuth === false || !arrivals.length || this.ports.disposed())
      return undefined
    let selected: { message: Message; candidate: AuthCandidate } | undefined
    // Limit body work to fresh arrivals; fetching never marks them as read or opens a URL.
    for (const arrival of arrivals) {
      try {
        const [fetched] = await provider.messages(account, [arrival.id], true)
        if (!fetched) continue
        const message = await this.ports.readMessage(provider, account, fetched)
        const candidate = this.candidate(message)
        if (candidate) {
          selected = { message, candidate }
          break
        }
      } catch {
        this.ports.log('auth-extraction-failed')
      }
    }
    if (!selected) return undefined
    const { message, candidate } = selected
    const copy = this.authCopyQueue.then(async () => {
      const at = Date.parse(message.receivedAt)
      // Recheck after asynchronous body/decryption work and while waiting behind another account.
      if (
        this.ports.disposed() ||
        this.ports.settings().autoCopyAuth === false ||
        at <= (this.authArrivals.get(account.id)?.since ?? Infinity) ||
        at < this.latestAuthCopy ||
        Date.now() - at > 5 * 60_000 ||
        !this.ports.isCurrent(account, provider) ||
        (message.security?.encrypted && !this.ports.canReadEncrypted())
      )
        return undefined
      const label = candidate.type === 'code' ? 'code' : 'link'
      try {
        await this.ports.clipboard.writeText(candidate.value)
        if ((await this.ports.clipboard.readText()) !== candidate.value)
          throw new Error('Clipboard mismatch')
      } catch {
        this.ports.log('auth-copy-failed')
        this.ports.notify(
          account,
          message,
          `Couldn’t copy verification ${label}`,
          `${account.name} · Open the email to copy it manually.`,
        )
        return undefined
      }
      this.latestAuthCopy = at
      const sender = message.from[0]?.name || message.from[0]?.email || 'New email'
      this.ports.notify(
        account,
        message,
        `Verification ${label} copied`,
        `${candidate.value}\n${sender} · ${account.name}`,
      )
      return message.threadId
    })
    this.authCopyQueue = copy.catch(() => {})
    return copy
  }
}
