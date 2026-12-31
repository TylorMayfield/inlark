import {
  ProviderError,
  connectionErrorCodes,
  defaultSettings,
  draftFingerprint,
  friendlyError,
  isMicrosoftMailHost,
  isProviderError,
  mergePages,
  microsoftSendLimit,
  nextAccountColor,
  type Account,
  type AccountAppearance,
  type AccountDetails,
  type Alias,
  type AliasInput,
  type AppEvent,
  type Attachment,
  type AuthDetector,
  type ConnectInput,
  type ConnectionCheck,
  type ConnectionConfig,
  type ConnectionFix,
  type ConnectionSettings,
  type ConnectionTest,
  type DiscoveryResult,
  type Draft,
  type FolderMappings,
  type MailAction,
  type MailProvider,
  type MailQuery,
  type Message,
  type MutationInput,
  type QueryPage,
  type Settings,
  type StagedAttachment,
} from '@inlark/core'
import { maxMessageBytes, securityKind } from '@inlark/crypto'
import { submitGraph, verifyGraph, type SubmissionFallback } from '@inlark/imap'
import { JmapProvider } from '@inlark/jmap'
import { app, clipboard, dialog, shell } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { chmod, copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { detectAuth } from '../shared/auth-detection'
import { AuthMailService } from './auth-mail'
import {
  CONNECTIONS_VERSION,
  migrateConnections,
  remembered,
  verifiedCertificates,
  withSendLimit,
  type Connection,
} from './connection-records'
import { EncryptionService, type CryptoTransport } from './encryption'
import { MailMutationService } from './mail-mutation-service'
import { MailNotifications } from './mail-notifications'
import { MailSubmissionService } from './mail-submissions'
import type { MicrosoftAuth, MicrosoftSession } from './microsoft-auth'
import { publicFetch } from './public-fetch'
import { remoteImageData } from './remote-image'
import { currentPriority, withPriority } from './request-priority'
import { SenderAvatarResolver, rasterType } from './sender-avatar'
import { JsonStore, decryptSecret, encryptSecret, secureStorageAvailable } from './storage'
import { draftErrorKind } from './submission-state'
import { FileSubmissionStorage } from './submission-storage'
import { createSubmissionTransport } from './submission-transport'
export { CONNECTIONS_VERSION, migrateConnections } from './connection-records'
export type { Connection } from './connection-records'

type Secrets = { password?: string; outgoingPassword?: string; microsoft?: MicrosoftSession }
/** Problems only the user can resolve, as opposed to a server that is unreachable for now. */
const needsUser = (error: unknown) => isProviderError(error, 'authentication', 'imapDisabled')
/** Creates the provider for a non-JMAP connection. Replaced in tests. */
export type ProviderFactory = (input: {
  connectionId: string
  config: ConnectionConfig
  secrets: Pick<Secrets, 'password' | 'outgoingPassword'>
  /** Signs in with an access token instead of a password, fetched for every connection. */
  accessToken?: () => Promise<string>
  /** Another way to send when the outgoing server refuses the mailbox. */
  fallback?: SubmissionFallback
  /** The provider files its own Sent copies, so inlark files none. */
  serverSentCopy?: boolean
  name: string
  folders?: FolderMappings
  /** A test connection must leave nothing behind on disk. */
  temporary?: boolean
  /** Where this connection may keep local data, removed when it is disconnected. */
  directory: string
  readAttachment: (id: string) => Promise<Uint8Array>
  /** Finds the code or link a list row shows. */
  detectAuth?: AuthDetector
}) => MailProvider
export interface ServiceOptions {
  providers?: ProviderFactory
  discover?: (email: string) => Promise<DiscoveryResult>
  crypto?: () => CryptoTransport
  /** Signs accounts in with Microsoft. Without it, Outlook accounts can't be connected. */
  microsoft?: MicrosoftAuth
  /** For requests to Microsoft Graph. Defaults to the global `fetch`. */
  fetch?: typeof fetch
}
export class MailService {
  settings: Settings = defaultSettings
  accounts: Account[] = []
  private connections: Connection[] = []
  private providers = new Map<string, MailProvider>()
  private sessionSecrets = new Map<string, Secrets>()
  /** Whether Microsoft refuses SMTP for the mailbox behind each sign-in, once that is known. */
  private graphKnown = new WeakMap<MicrosoftSession, boolean>()
  private localDrafts = new Map<string, Draft>()
  private staging = new Map<string, StagedAttachment>()
  private busyDrafts = new Set<string>()
  private refreshing = new Set<string>()
  /** Connections that changed again while being refreshed, so they are refreshed once more. */
  private refreshAgain = new Set<string>()
  /**
   * The server's Email state each account was at when the window was last told to reload it, so a
   * check that finds nothing newer, or the echo of the user's own change, costs no reload.
   */
  private reported = new Map<string, string>()
  /** Each account's folders and rights as last checked, so folder changes reload the window. */
  private folderShapes = new Map<string, string>()
  private mutations: MailMutationService
  private submission: MailSubmissionService
  private authentication: AuthMailService
  private notifications: MailNotifications
  private disposed = false
  private indexingEmit?: ReturnType<typeof setTimeout>
  private timer?: ReturnType<typeof setInterval>
  private logs: { at: string; event: string; state?: string }[] = []
  private senderAvatars = new SenderAvatarResolver()
  readonly encryption: EncryptionService
  private protectedLoaded = new Set<string>()
  private protectionTransition = false
  private draftWrites: Promise<unknown> = Promise.resolve()
  constructor(
    private store: JsonStore,
    private emit: (event: AppEvent) => void,
    private options: ServiceOptions = {},
  ) {
    this.mutations = new MailMutationService({
      provider: (accountId) => this.provider(accountId),
      guard: (accountId, task) => this.guard(accountId, task),
      query: (query, cursor) => this.query(query, cursor),
      changed: (accountId) => this.changed(accountId),
      emit: (event) => this.emit(event),
    })
    this.submission = new MailSubmissionService(new FileSubmissionStorage(store), {
      drafts: {
        get: (id) => this.localDrafts.get(id),
        set: (draft) => {
          this.localDrafts.set(draft.id, draft)
        },
        save: (draft) => this.saveDraft(draft),
        persist: () => this.persistDrafts(),
        complete: (draft) => this.completeDraft(draft),
        requireProtected: (draft) => this.requireProtectedDraft(draft),
        addRecovery: (draft) => {
          this.localDrafts.set(draft.id, draft)
          if (draft.encryption === 'encrypt') this.protectedLoaded.add(draft.id)
        },
      },
      busy: this.busyDrafts,
      transport: createSubmissionTransport({
        provider: (accountId) => this.provider(accountId),
        guard: (accountId, task) => this.guard(accountId, task),
        serverMessages: (provider, account, ids, body, encrypted) =>
          this.serverMessages(provider, account, ids, body, encrypted),
        protectedMime: async (draft, messageId) =>
          (draft.encryption && draft.encryption !== 'none') ||
          this.encryption.identity(draft.accountId, draft.identityId)?.enabled
            ? this.protectedMime(draft, messageId)
            : undefined,
        uploadDraft: (draft) => this.uploadDraft(draft),
        removePreviousDraft: (provider, account, draft) =>
          this.removePreviousDraft(provider, account, draft),
      }),
      locking: () => this.protectionTransition,
      undoSeconds: () => this.settings.undoSendSeconds,
      accepted: (account) => this.outgoing(account.connectionId, undefined),
      changed: (accountId) => this.changed(accountId),
      emit: (event) => this.emit(event),
      log: (event, state) => this.log(event, state),
    })
    this.notifications = new MailNotifications({
      settings: () => this.settings,
      emit: (event) => this.emit(event),
      log: (event) => this.log(event),
    })
    this.authentication = new AuthMailService(store, {
      settings: () => this.settings,
      disposed: () => this.disposed,
      isCurrent: (account, provider) =>
        this.providers.get(account.connectionId) === provider &&
        this.accounts.some((item) => item.id === account.id),
      canReadEncrypted: () => this.encryption.vault.unlocked,
      readMessage: (provider, account, message) => this.readMessage(provider, account, message),
      changed: (accountId) => this.changed(accountId),
      log: (event) => this.log(event),
      clipboard: {
        writeText: (text) => clipboard.writeText(text),
        readText: () => clipboard.readText(),
      },
      notify: (account, message, title, body) =>
        this.notifications.auth(account, message, title, body),
    })
    this.encryption = new EncryptionService(store, options.crypto, (accountId, email) =>
      this.guard(
        accountId,
        (provider, account) => provider.encryptionHints?.(account, email) || Promise.resolve([]),
      ),
    )
  }
  private log(event: string, state?: string) {
    this.logs.push({ at: new Date().toISOString(), event, state })
    this.logs = this.logs.slice(-200)
  }
  async init() {
    await this.store.init()
    await this.encryption.init()
    this.settings = { ...defaultSettings, ...(await this.store.read('settings', defaultSettings)) }
    this.connections = await this.store.read<Connection[]>('connections', [], {
      version: CONNECTIONS_VERSION,
      migrate: migrateConnections,
    })
    this.accounts = this.connections.flatMap((c) =>
      c.accounts.map((a) => ({
        ...a,
        protocol: c.config.protocol,
        status: 'connecting' as const,
      })),
    )
    this.localDrafts = new Map((await this.store.read<Draft[]>('drafts', [])).map((d) => [d.id, d]))
    await this.authentication.init()
    this.staging = new Map(
      (await this.store.read<StagedAttachment[]>('staging', [])).map((a) => [a.id, a]),
    )
    await this.submission.init()
    void Promise.allSettled(this.connections.map((c) => this.reconnect(c.id)))
    this.timer = setInterval(() => void this.refresh(), 60_000)
  }
  encryptionStatus = () => this.encryption.status()
  private async sendingIdentity(accountId: string, identityId: string) {
    const identity = (await this.identities(accountId)).find((i) => i.id === identityId)
    if (!identity) throw new Error('Choose a valid sending identity.')
    return identity
  }
  setupEncryption = async (input: {
    accountId: string
    identityId: string
    action: 'create' | 'import' | 'replace' | 'historical'
    importReplacement?: boolean
    password?: string
    keyPassword?: string
  }) =>
    this.encryption.setup(
      await this.sendingIdentity(input.accountId, input.identityId),
      input.action,
      input.password,
      input.keyPassword,
      input.importReplacement,
    )
  setEncryptionPreference = (
    accountId: string,
    identityId: string,
    enabled: boolean,
    prefer: boolean,
  ) => this.encryption.preference(accountId, identityId, enabled, prefer)
  exportEncryptionKey = (fingerprint: string, kind: 'public' | 'backup', password?: string) =>
    this.encryption.exportKey(fingerprint, kind, password)
  revokeEncryptionKey = (fingerprint: string) => this.encryption.revoke(fingerprint)
  postponeEncryptionBackup = (fingerprint: string) => this.encryption.postpone(fingerprint)
  discoverEncryptionKeys = (email: string, refresh?: boolean) =>
    this.encryption.discover(email, refresh)
  acceptEncryptionKey = (email: string, fingerprint: string, confirmed: boolean) =>
    this.encryption.accept(email, fingerprint, confirmed)
  encryptionReadiness = (accountId: string, identityId: string, recipients: string[]) =>
    this.encryption.readiness(accountId, identityId, recipients)
  unlockEncryption = async (password?: string) => {
    const status = await this.encryption.unlock(password)
    for (const id of this.encryption.vault.ids('attachment-meta:')) {
      const attachment = this.encryption.vault.json<StagedAttachment>(id)!
      if (this.staging.get(attachment.id)?.blobId?.startsWith('vault:'))
        this.staging.set(attachment.id, attachment)
    }
    for (const id of this.encryption.vault.ids('draft:')) {
      const draft = this.encryption.vault.json<Draft>(id)!
      // Submission reconciliation is authoritative after a crash.
      const stub = this.localDrafts.get(draft.id)
      const journal = this.submission.state(draft.id)
      if (
        stub &&
        stub.encryption !== 'encrypt' &&
        (stub.status === 'sent' || stub.updatedAt >= draft.updatedAt)
      )
        continue
      if (
        stub?.status === 'sent' &&
        (stub.encryption !== 'encrypt' || journal?.state === 'sent' || journal?.dismissed)
      )
        continue
      this.localDrafts.set(draft.id, { ...draft, ...(stub ? { status: stub.status } : {}) })
      this.protectedLoaded.add(draft.id)
    }
    this.emit({ type: 'encryption', locked: false })
    return status
  }
  lockEncryption = async () => {
    if (this.protectionTransition) throw new Error('The vault is already locking.')
    this.protectionTransition = true
    try {
      await this.draftWrites
      if (this.busyDrafts.size)
        throw new Error('Wait for drafts and sends to finish before locking.')
      await this.persistDrafts()
      await this.encryption.lock()
      this.localDrafts = new Map(
        (await this.store.read<Draft[]>('drafts', [])).map((d) => [d.id, d]),
      )
      this.staging = new Map(
        (await this.store.read<StagedAttachment[]>('staging', [])).map((a) => [a.id, a]),
      )
      this.protectedLoaded.clear()
      this.emit({ type: 'encryption', locked: true })
    } finally {
      this.protectionTransition = false
    }
  }
  transferEncryption = async (input: {
    accountId: string
    identityId: string
    action: 'export' | 'import'
    code?: string
    password?: string
  }) =>
    this.encryption.transfer(
      await this.sendingIdentity(input.accountId, input.identityId),
      input.action,
      input.code,
      input.password,
    )
  private async protectedMime(draft: Draft, messageId: string, serverDraft = false) {
    const { provider } = this.provider(draft.accountId)
    if (!provider.rawMessage) throw new Error('This provider cannot safely support encrypted mail.')
    const identity = await this.sendingIdentity(draft.accountId, draft.identityId)
    const attachments = await Promise.all(
      draft.attachments.map(async (a) => ({
        ...a,
        content: await this.readStagedAttachment(a.id),
      })),
    )
    return this.encryption.compose(draft, identity, messageId, attachments, serverDraft)
  }
  bootstrap = async () => ({
    accounts: this.accounts,
    settings: this.settings,
    secureStorage: secureStorageAvailable(),
    demo: false,
    version: app.getVersion(),
  })
  private saveConnections() {
    return this.store.write('connections', this.connections, CONNECTIONS_VERSION)
  }
  private async persistDrafts() {
    const records: [string, Uint8Array | undefined][] = []
    const saved = [...this.localDrafts.values()].map((draft) => {
      if (draft.encryption !== 'encrypt') return draft
      if (this.encryption.vault.unlocked && this.protectedLoaded.has(draft.id))
        records.push(['draft:' + draft.id, Buffer.from(JSON.stringify(draft))])
      return {
        ...draft,
        html: '',
        text: '',
        attachments: [],
        serverFingerprint: draft.serverFingerprint?.match(/^[a-f0-9]{64}$/)?.[0],
        error: 'Unlock the encryption vault to resume this draft.',
      }
    })
    if (records.length) await this.encryption.vault.putMany(records)
    await this.store.write('drafts', saved)
  }
  private account(id: string): Account {
    const a = this.accounts.find((a) => a.id === id)
    if (!a) throw new Error('Account not found.')
    return a
  }
  private provider(accountId: string) {
    const account = this.account(accountId),
      provider = this.providers.get(account.connectionId)
    if (!provider) throw new Error('This account is disconnected. Reconnect it in Settings.')
    return { account, provider }
  }
  private patchAccounts(connectionId: string, patch: Partial<Account>) {
    this.accounts = this.accounts.map((a) =>
      a.connectionId === connectionId ? { ...a, ...patch } : a,
    )
    this.emit({ type: 'accounts', accounts: this.accounts })
  }
  private status(connectionId: string, state: Account['status'], error?: string) {
    // Every reload of the window costs server requests, so an unchanged status sends nothing.
    const accounts = this.accounts.filter((a) => a.connectionId === connectionId)
    if (accounts.length && accounts.every((a) => a.status === state && a.error === error)) return
    this.patchAccounts(connectionId, { status: state, error })
  }
  /**
   * Tells the window that mail changed so it reloads, and remembers which server state that reload
   * shows at least: `emailState` when the server announced it, else the newest the provider saw.
   */
  private changed(accountId?: string, emailState?: string) {
    if (accountId) {
      const account = this.accounts.find((a) => a.id === accountId)
      const state =
        emailState ?? (account && this.providers.get(account.connectionId)?.getStateToken(account))
      if (state) this.reported.set(accountId, state)
      else this.reported.delete(accountId)
    }
    this.emit({ type: 'changed', accountId })
  }
  /** Outgoing problems are tracked apart from incoming ones: reading can still work. */
  private outgoing(connectionId: string, error?: string) {
    const current = this.accounts.find((a) => a.connectionId === connectionId)
    if (current && current.outgoingError !== error)
      this.patchAccounts(connectionId, { outgoingError: error })
  }
  private async guard<T>(
    accountId: string,
    fn: (provider: MailProvider, account: Account) => Promise<T>,
  ): Promise<T> {
    const { provider, account } = this.provider(accountId)
    try {
      const result = await fn(provider, account)
      if (account.status !== 'connected') this.status(account.connectionId, 'connected')
      return result
    } catch (error) {
      if (error instanceof ProviderError && connectionErrorCodes.includes(error.code))
        this.status(
          account.connectionId,
          needsUser(error) ? 'authentication' : 'offline',
          friendlyError(error),
        )
      // Neither resolves by retrying, so sending stays marked unavailable until the user acts.
      if (isProviderError(error, 'outgoingAuthentication', 'outgoingCertificate'))
        this.outgoing(account.connectionId, friendlyError(error))
      this.log('request-failed', error instanceof ProviderError ? error.code : 'local')
      throw error
    }
  }
  private microsoftAuth(): MicrosoftAuth {
    if (!this.options.microsoft)
      throw new Error('Microsoft sign-in is not available in this build.')
    return this.options.microsoft
  }
  startMicrosoftSignIn = (email: string) => this.microsoftAuth().start(email)
  finishMicrosoftSignIn = (id: string) => this.microsoftAuth().finish(id)
  cancelMicrosoftSignIn = async (id: string): Promise<void> => this.microsoftAuth().cancel(id)
  /** The Microsoft sign-in to use: the one just finished, or the one kept with the connection. */
  private microsoftSession(input: ConnectInput): MicrosoftSession | undefined {
    if (!input.microsoft) return undefined
    const connection = this.connections.find((c) => c.id === input.connectionId)
    const session = input.microsoft.grant
      ? this.microsoftAuth().grant(input.microsoft.grant)
      : connection && this.secrets(connection)?.microsoft
    if (!session) throw new ProviderError('authentication', 'Sign in with Microsoft to continue.')
    return session
  }
  /**
   * A Microsoft token is only ever presented to Microsoft's own servers, whatever the window or
   * a domain's published settings ask for, and only over a connection the public certificate
   * authorities vouch for: a certificate trusted by hand has no place on Microsoft's servers.
   * One sign-in covers both servers, under the account's own login name.
   */
  private microsoftConfig(config: ConnectionConfig, session?: MicrosoftSession): ConnectionConfig {
    if (!session) return config
    if (
      config.protocol !== 'imap' ||
      !isMicrosoftMailHost(config.incoming.host) ||
      !isMicrosoftMailHost(config.outgoing.host)
    )
      throw new Error(
        'Microsoft sign-in only works with Microsoft’s own mail servers. Check the incoming and outgoing server names.',
      )
    const { certificate: _incoming, ...incoming } = config.incoming
    const { certificate: _outgoing, ...outgoing } = config.outgoing
    return {
      ...config,
      incoming,
      outgoing: { ...outgoing, username: incoming.username },
      outgoingSameCredentials: true,
    }
  }
  /**
   * Sends through Microsoft Graph once Microsoft refuses SMTP for the mailbox. What a connection
   * check learns about that is remembered with the sign-in, so connecting doesn't ask again.
   */
  private graphFallback(session: MicrosoftSession, saved = false): SubmissionFallback {
    const token = () => session.accessToken('graph')
    const options = { fetch: this.options.fetch }
    return {
      active: this.graphKnown.get(session) ?? saved,
      limit: microsoftSendLimit,
      verify: () => verifyGraph(token, options),
      submit: (message) => submitGraph(token, message, options),
      onChange: (active) => void this.graphKnown.set(session, active),
    }
  }
  /** Keeps the token Microsoft just issued in place of the one it replaces. */
  private async saveMicrosoftToken(connectionId: string, token: string) {
    const connection = this.connections.find((c) => c.id === connectionId)
    const saved = connection?.microsoft
    // A session-only login keeps nothing on disk.
    if (!connection || !saved || (!saved.secret && !saved.localSecret)) return
    try {
      connection.microsoft = saved.secret
        ? { ...saved, secret: encryptSecret(token) }
        : { ...saved, localSecret: token }
      await this.saveConnections()
    } catch {
      // The previous token stays saved and usually still works.
      this.log('microsoft-token-save-failed')
    }
  }
  private async setGraphSending(connectionId: string, active: boolean) {
    const connection = this.connections.find((c) => c.id === connectionId)
    if (!connection?.microsoft || !!connection.microsoft.graph === active) return
    const { graph: _graph, ...rest } = connection.microsoft
    connection.microsoft = active ? { ...rest, graph: true } : rest
    this.accounts = this.accounts.map((a) =>
      a.connectionId === connectionId ? { ...a, limits: withSendLimit(a.limits, active) } : a,
    )
    connection.accounts = connection.accounts.map((a) => ({
      ...a,
      limits: withSendLimit(a.limits, active),
    }))
    this.emit({ type: 'accounts', accounts: this.accounts })
    await this.saveConnections().catch(() => this.log('connections-save-failed'))
  }
  private createProvider(
    id: string,
    input: Pick<ConnectInput, 'config' | 'name' | 'password' | 'outgoingPassword' | 'folders'>,
    temporary = false,
    microsoft?: { session: MicrosoftSession; fallback: SubmissionFallback },
  ): MailProvider {
    const config = input.config
    if (config.protocol === 'jmap')
      return new JmapProvider({
        serverUrl: config.serverUrl,
        authorization:
          'Basic ' + Buffer.from(config.username + ':' + (input.password ?? '')).toString('base64'),
        connectionId: id,
        name: input.name,
        detectAuth,
        priority: currentPriority,
      })
    if (!this.options.providers) throw new Error('IMAP accounts are not available in this build.')
    // Checked where the token is handed over, whatever led here.
    if (
      microsoft &&
      !(isMicrosoftMailHost(config.incoming.host) && isMicrosoftMailHost(config.outgoing.host))
    )
      throw new Error('Microsoft sign-in only works with Microsoft’s own mail servers.')
    return this.options.providers({
      connectionId: id,
      config,
      name: input.name,
      folders: input.folders,
      secrets: { password: input.password, outgoingPassword: input.outgoingPassword },
      ...(microsoft
        ? {
            accessToken: () => microsoft.session.accessToken('mail'),
            fallback: microsoft.fallback,
            serverSentCopy: true,
          }
        : {}),
      temporary,
      directory: join(this.store.directory, 'index', id),
      readAttachment: this.readStagedAttachment,
      detectAuth,
    })
  }
  discover = async (email: string): Promise<DiscoveryResult> => {
    if (!this.options.discover) throw new Error('Automatic setup is not available in this build.')
    return this.options.discover(email)
  }
  /** Signs in to each server separately and reports each result. Nothing is saved or sent. */
  testConnection = async (input: ConnectInput): Promise<ConnectionTest> => {
    let session: MicrosoftSession | undefined
    try {
      session = this.microsoftSession(input)
    } catch (error) {
      // No sign-in to check with is a result like any other: the window asks Microsoft again.
      if (!isProviderError(error, 'authentication')) throw error
      return { incoming: { ok: false, error: friendlyError(error), fix: 'microsoftSignIn' } }
    }
    input = { ...input, config: this.microsoftConfig(verifiedCertificates(input.config), session) }
    const saved = this.connections.find((c) => c.id === input.connectionId)
    const provider = this.createProvider(
      'test-' + randomUUID(),
      input,
      true,
      session && { session, fallback: this.graphFallback(session, !!saved?.microsoft?.graph) },
    )
    const result: ConnectionTest = { incoming: { ok: false } }
    /** What the user can do about a refusal that signing in again would not resolve. */
    const fixFor = (error: unknown): ConnectionFix | undefined =>
      !session
        ? undefined
        : isProviderError(error, 'imapDisabled')
          ? session.personal
            ? 'outlookImap'
            : 'microsoftImapAdmin'
          : isProviderError(error, 'authentication', 'outgoingAuthentication')
            ? 'microsoftSignIn'
            : undefined
    /** A refused certificate is read again without signing in, so the user can review it. */
    const failed = async (server: 'incoming' | 'outgoing', error: unknown) => {
      const fix = fixFor(error)
      const login = input.config.protocol === 'imap' ? input.config.incoming.username : ''
      // The browser may be signed in to another Microsoft account than the one being set up.
      const other =
        fix === 'microsoftSignIn' &&
        session?.email &&
        session.email.toLowerCase() !== login.toLowerCase()
          ? `Microsoft signed you in as ${session.email}, which isn’t ${login}.`
          : undefined
      const untrusted = isProviderError(error, 'certificate', 'outgoingCertificate')
      // Microsoft's servers always present a publicly trusted certificate, so another one is
      // never offered for review: trusting it would hand the sign-in to whoever presented it.
      if (session && untrusted)
        return {
          ok: false,
          error:
            'The certificate this connection presented isn’t publicly trusted, so inlark didn’t sign in. Microsoft’s own servers always present one that is. A network that inspects encrypted connections can cause this.',
        }
      const check: ConnectionCheck = {
        ok: false,
        error: other || friendlyError(error),
        ...(fix ? { fix } : {}),
      }
      const certificate =
        untrusted && (await provider.inspectCertificate?.(server).catch(() => undefined))
      return certificate ? { ...check, certificate } : check
    }
    try {
      const [accounts] = await Promise.allSettled([provider.connect()])
      if (accounts.status === 'fulfilled') {
        result.incoming = accounts.value.length
          ? { ok: true }
          : { ok: false, error: 'This login does not provide an accessible mail account.' }
        if (accounts.value[0] && provider.folderMappings)
          result.folders = await provider.folderMappings(accounts.value[0]).catch(() => undefined)
      } else result.incoming = await failed('incoming', accounts.reason)
      if (provider.verifyOutgoing)
        result.outgoing = await provider.verifyOutgoing().then(
          (): ConnectionCheck =>
            session && this.graphKnown.get(session)
              ? { ok: true, note: 'Sends another way: Microsoft has switched off SMTP here' }
              : { ok: true },
          (error) => failed('outgoing', error),
        )
      return result
    } finally {
      provider.dispose()
      await provider.close?.()
    }
  }
  /** `reconnecting` restores a saved login, so labels and names edited since then are kept. */
  connect = async (input: ConnectInput, reconnecting = false): Promise<Account[]> => {
    const session = this.microsoftSession(input)
    input = { ...input, config: this.microsoftConfig(verifiedCertificates(input.config), session) }
    const id = input.connectionId || randomUUID()
    const previous = this.connections.find((c) => c.id === id)
    if (previous && previous.config.protocol !== input.config.protocol)
      throw new Error('Remove this account and add it again to change its protocol.')
    const outgoingPassword =
      input.config.protocol === 'imap' && !input.config.outgoingSameCredentials
        ? input.outgoingPassword
        : undefined
    const fallback = session && this.graphFallback(session, !!previous?.microsoft?.graph)
    // Microsoft replaces the long-lived token as it is used. Nothing is kept until the
    // connection is saved below; from then on every replacement is.
    if (session) session.onRotate = (next) => void this.saveMicrosoftToken(id, next)
    const provider = this.createProvider(
      id,
      { ...input, outgoingPassword },
      false,
      session && fallback && { session, fallback },
    )
    let accounts: Account[]
    let folders = input.folders ?? previous?.folders
    try {
      accounts = await provider.connect()
      if (!accounts.length)
        throw new Error('This login does not provide an accessible mail account.')
      // A new or edited IMAP login must reach both servers. Restoring one only needs incoming mail.
      if (!reconnecting && provider.verifyOutgoing) await provider.verifyOutgoing()
      if (input.folders && provider.setFolderMappings) {
        const review = await provider.setFolderMappings(accounts[0], input.folders)
        // Saved as plain paths, as the server named them, so a reconnect never creates them again.
        folders = Object.fromEntries(
          Object.keys(input.folders).map((role) => {
            const value = review.mappings[role as keyof typeof review.mappings]
            return [role, value ? { path: value.path } : null]
          }),
        )
      }
      const used = this.accounts.filter((a) => a.connectionId !== id).map((a) => a.color)
      for (const account of accounts) {
        const identities = await provider.identities(account)
        account.email =
          identities[0]?.email ||
          (input.config.protocol === 'imap' ? input.config.email : input.config.username)
        account.sessionOnly = !input.remember
        account.protocol = input.config.protocol
        // Checking the outgoing server may have just found that Microsoft refuses SMTP here.
        if (fallback) account.limits = withSendLimit(account.limits, fallback.active)
        // Reconnecting must never reset what the user picked for this account.
        const known = this.accounts.find((a) => a.id === account.id)
        account.color = known?.color || nextAccountColor(used)
        account.seed = known?.seed
        account.image = known?.image
        if (reconnecting && known) {
          account.name = known.name
          account.senderName = known.senderName
        } else account.senderName = input.senderName?.trim() || undefined
        // Aliases belong to the account rather than its login, so editing the login keeps them.
        const aliases = known?.aliases?.filter(
          (a) => a.email.toLowerCase() !== account.email.toLowerCase(),
        )
        if (aliases?.length) account.aliases = aliases
        used.push(account.color)
      }
      const keep = (value?: string) =>
        input.remember && secureStorageAvailable() && value ? encryptSecret(value) : undefined
      const local = (value: string | undefined, encrypted?: string) =>
        input.remember && !encrypted ? value : undefined
      const secret = keep(input.password)
      const outgoingSecret = keep(outgoingPassword)
      const token = session?.refreshToken()
      const tokenSecret = keep(token)
      const connection: Connection = {
        id,
        name: input.name,
        config: input.config,
        secret,
        localSecret: local(input.password, secret),
        outgoingSecret,
        outgoingLocalSecret: outgoingPassword ? local(outgoingPassword, outgoingSecret) : undefined,
        ...(session
          ? {
              microsoft: {
                personal: session.personal,
                ...(fallback?.active ? { graph: true } : {}),
                secret: tokenSecret,
                localSecret: local(token, tokenSecret),
              },
            }
          : {}),
        folders,
        accounts,
      }
      this.connections = [...this.connections.filter((c) => c.id !== id), connection]
      await this.saveConnections()
    } catch (error) {
      provider.dispose()
      void provider.close?.()
      if (previous) this.status(id, 'authentication', friendlyError(error))
      throw error
    }
    const old = this.providers.get(id)
    if (old) {
      old.dispose()
      await old.close?.()
    }
    this.providers.set(id, provider)
    this.sessionSecrets.set(id, { password: input.password, outgoingPassword, microsoft: session })
    if (session && fallback) {
      // From here on the connection owns the sign-in and keeps what changes about it.
      fallback.onChange = (active) => {
        this.graphKnown.set(session, active)
        void this.setGraphSending(id, active)
      }
      if (input.microsoft?.grant) this.microsoftAuth().release(input.microsoft.grant)
    }
    this.accounts = [...this.accounts.filter((a) => a.connectionId !== id), ...accounts]
    provider.subscribe((event) => {
      if (event.type === 'indexing' && event.accountId && event.indexing) {
        this.accounts = this.accounts.map((a) =>
          a.id === event.accountId
            ? { ...a, indexing: event.indexing!.complete ? undefined : event.indexing }
            : a,
        )
        this.emitAccountsSoon()
        return
      }
      if (event.type === 'status' && event.state) {
        this.status(id, event.state, event.message)
        return
      }
      // An announced state the window already shows, such as the echo of the user's own change,
      // needs no reload. The check below still runs, for notifications and copied codes.
      if (
        !event.emailState ||
        !event.accountId ||
        this.reported.get(event.accountId) !== event.emailState
      )
        this.changed(event.accountId, event.emailState)
      // Historical indexing adds older mail; only live changes may produce notifications.
      if (!event.historical) void this.refreshConnection(id)
    })
    this.status(id, 'connected')
    if (!reconnecting) this.outgoing(id, undefined)
    void this.refreshConnection(id)
    this.log('connected', input.config.protocol)
    void withPriority('background', () =>
      Promise.allSettled([
        this.syncPendingDrafts(),
        this.submission.retrySentCopies(
          new Set(
            this.accounts
              .filter((account) => account.connectionId === id)
              .map((account) => account.id),
          ),
        ),
      ]),
    )
    return accounts
  }
  private emitAccountsSoon() {
    if (this.indexingEmit) return
    this.indexingEmit = setTimeout(() => {
      this.indexingEmit = undefined
      this.emit({ type: 'accounts', accounts: this.accounts })
    }, 1000)
  }
  private secrets(connection: Connection): Secrets | undefined {
    const session = this.sessionSecrets.get(connection.id)
    if (session) return session
    if (connection.microsoft) {
      const { secret, localSecret, personal } = connection.microsoft
      const token = secret ? decryptSecret(secret) : localSecret
      if (!token || !this.options.microsoft) return undefined
      const { config } = connection
      const microsoft = this.options.microsoft.resume(
        token,
        personal,
        config.protocol === 'imap' ? config.email : undefined,
      )
      // Kept from now on, so a renewal that replaces the token is saved even if connecting fails.
      microsoft.onRotate = (next) => void this.saveMicrosoftToken(connection.id, next)
      this.sessionSecrets.set(connection.id, { microsoft })
      return { microsoft }
    }
    const password = connection.secret ? decryptSecret(connection.secret) : connection.localSecret
    if (!password) return undefined
    const outgoingPassword = connection.outgoingSecret
      ? decryptSecret(connection.outgoingSecret)
      : connection.outgoingLocalSecret
    return { password, outgoingPassword }
  }
  reconnect = async (id: string): Promise<void> => {
    const connection = this.connections.find((c) => c.id === id)
    if (!connection) throw new Error('Connection not found.')
    this.status(id, 'connecting')
    try {
      const secrets = this.secrets(connection)
      if (!secrets) throw new Error('This was a session-only login. Sign in again to reconnect.')
      await this.connect(
        {
          config: connection.config,
          name: connection.name,
          ...(secrets.microsoft
            ? { microsoft: {} }
            : { password: secrets.password, outgoingPassword: secrets.outgoingPassword }),
          remember: remembered(connection),
          connectionId: id,
        },
        true,
      )
    } catch (error) {
      this.status(
        id,
        error instanceof ProviderError && !needsUser(error) ? 'offline' : 'authentication',
        friendlyError(error),
      )
      this.log('reconnect-failed')
      throw error
    }
  }
  connectionSettings = async (connectionId: string): Promise<ConnectionSettings> => {
    const connection = this.connections.find((c) => c.id === connectionId)
    if (!connection) throw new Error('Connection not found.')
    let signedIn = false
    try {
      signedIn = !!connection.microsoft && !!this.secrets(connection)?.microsoft
    } catch {
      // A locked keyring only means the saved sign-in can't be used right now.
    }
    return {
      connectionId,
      name: connection.name,
      config: connection.config,
      remember: remembered(connection),
      folders: connection.folders,
      ...(signedIn ? { microsoft: true } : {}),
    }
  }
  folderMappings = async (accountId: string) =>
    this.guard(accountId, async (p, a) => {
      if (!p.folderMappings) throw new Error('This server defines its special folders itself.')
      return p.folderMappings(a)
    })
  setFolderMappings = async (accountId: string, mappings: FolderMappings) => {
    const account = this.account(accountId)
    const review = await this.guard(accountId, async (p, a) => {
      if (!p.setFolderMappings) throw new Error('This server defines its special folders itself.')
      return p.setFolderMappings(a, mappings)
    })
    this.connections = this.connections.map((c) =>
      c.id === account.connectionId
        ? {
            ...c,
            folders: Object.fromEntries(
              Object.entries(review.mappings).map(([role, value]) => [
                role,
                value ? { path: value.path } : null,
              ]),
            ),
          }
        : c,
    )
    await this.saveConnections()
    this.changed(accountId)
    return review
  }
  /** Saves a change to one account's own settings, which never needs signing in again. */
  private async editAccount(accountId: string, patch: (a: Account) => Partial<Account>) {
    const account = this.account(accountId)
    const apply = (a: Account): Account => (a.id === accountId ? { ...a, ...patch(a) } : a)
    this.accounts = this.accounts.map(apply)
    this.connections = this.connections.map((c) =>
      c.id === account.connectionId ? { ...c, accounts: c.accounts.map(apply) } : c,
    )
    await this.saveConnections()
    this.emit({ type: 'accounts', accounts: this.accounts })
    return this.accounts
  }
  updateAccount = async (accountId: string, appearance: AccountAppearance): Promise<Account[]> => {
    if (appearance.image) {
      const [, type, data] = appearance.image.match(/^data:([^;]+);base64,(.*)$/)!
      if (rasterType(Buffer.from(data, 'base64')) !== type)
        throw new Error('This picture could not be read. Choose a PNG, JPEG or WebP image.')
    }
    return this.editAccount(accountId, () => ({ seed: appearance.seed, image: appearance.image }))
  }
  updateAccountDetails = async (accountId: string, details: AccountDetails): Promise<Account[]> =>
    this.editAccount(accountId, (a) => ({
      name: details.name.trim() || a.name,
      senderName: details.senderName.trim() || undefined,
    }))
  setAliases = async (accountId: string, input: AliasInput[]): Promise<Account[]> => {
    const account = this.account(accountId)
    if (account.protocol !== 'imap')
      throw new Error('This server manages its own sending addresses.')
    const taken = new Set([account.email.toLowerCase()])
    const aliases = input.map((alias): Alias => {
      const email = alias.email.trim()
      if (taken.has(email.toLowerCase()))
        throw new Error(email + ' is already one of this account’s addresses.')
      taken.add(email.toLowerCase())
      // Only a known ID is kept, so drafts and signatures stay with the alias they belong to.
      const id = account.aliases?.some((a) => a.id === alias.id) ? alias.id! : randomUUID()
      const name = alias.name?.trim()
      return { id, email, ...(name ? { name } : {}) }
    })
    return this.editAccount(accountId, () => ({ aliases: aliases.length ? aliases : undefined }))
  }
  disconnect = async (id: string): Promise<void> => {
    const accountIds = new Set(this.accounts.filter((a) => a.connectionId === id).map((a) => a.id))
    const provider = this.providers.get(id)
    provider?.dispose()
    await provider?.close?.()
    this.providers.delete(id)
    this.sessionSecrets.delete(id)
    this.connections = this.connections.filter((c) => c.id !== id)
    this.accounts = this.accounts.filter((a) => a.connectionId !== id)
    for (const draft of this.localDrafts.values())
      if (accountIds.has(draft.accountId)) await this.deleteDraftLocal(draft.id)
    await this.submission.forgetAccounts(accountIds)
    for (const key of accountIds) {
      this.reported.delete(key)
      this.folderShapes.delete(key)
    }
    this.notifications.forgetAccounts(accountIds)
    await this.authentication.forgetAccounts(accountIds)
    // The local message index belongs to this connection only.
    await rm(join(this.store.directory, 'index', id), { recursive: true, force: true })
    this.notifications.emitUnread()
    this.mutations.clearUndo()
    await this.saveConnections()
    await this.persistDrafts()
    await this.submission.persist()
    this.emit({ type: 'accounts', accounts: this.accounts })
    this.changed()
  }
  mailboxes = (id: string) => this.guard(id, (p, a) => p.mailboxes(a))
  identities = (id: string) => this.guard(id, (p, a) => p.identities(a))
  private async serverMessages(
    provider: MailProvider,
    account: Account,
    ids: string[],
    bodies = true,
    protectedMessage = false,
  ) {
    const messages = (await provider.messages(account, ids, bodies)).map(
      ({ plainSource: _, ...message }) => message,
    )
    if (!provider.rawMessage) return messages
    return Promise.all(
      messages.map(async (message) => {
        if (
          !protectedMessage &&
          !message.security?.encrypted &&
          !/-----BEGIN PGP MESSAGE-----/.test(message.text || '')
        )
          return message
        const raw = await provider.rawMessage!(account, message.id, maxMessageBytes)
        if (securityKind(raw))
          return {
            ...message,
            html: '',
            text: '',
            preview: '',
            protectedRevision: createHash('sha256').update(raw).digest('hex'),
          }
        return message
      }),
    )
  }
  /**
   * A message as the user should see it: decrypted and verified where it needs to be. Its full
   * source is fetched only when the provider can't tell that it is plain.
   */
  private async readMessage(provider: MailProvider, account: Account, message: Message) {
    const { plainSource, ...plain } = message
    if (!provider.rawMessage) return plain
    return this.encryption.read(
      plain,
      plainSource ?? (await provider.rawMessage(account, message.id, maxMessageBytes)),
    )
  }
  /** A prefetch, for a conversation the user may open next, waits behind what they are opening. */
  conversation = (id: string, threadId: string, prefetch = false) =>
    withPriority(prefetch ? 'normal' : 'interactive', () => this.openConversation(id, threadId))
  private openConversation = (id: string, threadId: string) =>
    this.guard(id, async (p, a) => {
      const messages = await p.conversation(a, threadId)
      const read = await Promise.all(
        messages.map(async (message) => {
          const read = await this.readMessage(p, a, message)
          const candidate = this.authentication.candidate(read)
          return {
            ...read,
            authCandidate: candidate && {
              type: candidate.type,
              value: candidate.value,
              ...(candidate.action ? { action: candidate.action } : {}),
            },
          }
        }),
      )
      await this.authentication.correctListed(a.id, read)
      return read
    })
  query = async (query: MailQuery, cursor?: Record<string, number>): Promise<QueryPage> => {
    const accounts = this.accounts.filter(
      (a) => (!query.accountId || query.accountId === a.id) && (!cursor || a.id in cursor),
    )
    if (!accounts.length) return { items: [], total: 0, failedAccounts: [] }
    const settled = await Promise.allSettled(
      accounts.map(async (a) => ({
        accountId: a.id,
        position: cursor?.[a.id] || 0,
        page: await this.guard(a.id, (p, account) =>
          p.query(account, query, cursor?.[a.id] || 0, 50),
        ),
      })),
    )
    const pages = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []))
    if (!pages.length)
      throw new Error(
        'Mail is unavailable. Reconnect an account or try again shortly. Previously opened messages remain in your cache.',
      )
    const result = mergePages(pages, 50)
    this.authentication.list(result.items)
    result.failedAccounts = accounts
      .filter((_, i) => settled[i].status === 'rejected')
      .map((a) => a.id)
    return result
  }
  mutate = (input: MutationInput) => this.mutations.mutate(input)
  mutateAll = (query: MailQuery, action: MailAction) => this.mutations.mutateAll(query, action)
  undo = (id: string) => this.mutations.undo(id)
  folder = async (input: {
    accountId: string
    operation: 'create' | 'rename' | 'delete'
    id?: string
    name?: string
    parentId?: string
  }) => {
    await this.guard(input.accountId, (p, a) =>
      p.folder(a, input.operation, input.id, input.name, input.parentId),
    )
    this.changed(input.accountId)
  }
  // Sent records also serve as tombstones for a stale renderer draft after a crash.
  drafts = async () => [...this.localDrafts.values()]
  stageRemoteAttachments = async (
    accountId: string,
    attachments: Attachment[],
    protectedDraft = false,
  ): Promise<StagedAttachment[]> => {
    if (this.protectionTransition) throw new Error('The vault is locking.')
    const directory = join(this.store.directory, 'attachments')
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const staged: StagedAttachment[] = []
    for (const attachment of attachments) {
      const bytes = await this.attachmentBytes(accountId, attachment)
      const item: StagedAttachment = {
        id: randomUUID(),
        name: attachment.name,
        type: attachment.type,
        size: bytes.length,
        cid: attachment.cid,
      }
      if (protectedDraft) {
        await this.protectStagedAttachment(item, bytes)
      } else await writeFile(join(directory, item.id), bytes, { mode: 0o600 })
      this.staging.set(item.id, item)
      staged.push(item)
      await this.persistStaging()
    }
    return staged
  }
  /** Reads a staged attachment. Only IDs recorded by this service resolve to files. */
  private async protectStagedAttachment(attachment: StagedAttachment, bytes: Uint8Array) {
    const protectedAttachment = { ...attachment, blobId: 'vault:' + attachment.id }
    await this.encryption.vault.putMany([
      ['attachment:' + attachment.id, bytes],
      ['attachment-meta:' + attachment.id, Buffer.from(JSON.stringify(protectedAttachment))],
    ])
    Object.assign(attachment, protectedAttachment)
  }
  private persistStaging() {
    return this.store.write(
      'staging',
      [...this.staging.values()].map((attachment) =>
        attachment.blobId?.startsWith('vault:')
          ? {
              id: attachment.id,
              size: attachment.size,
              name: 'Protected attachment',
              type: 'application/octet-stream',
              blobId: attachment.blobId,
            }
          : attachment,
      ),
    )
  }
  readStagedAttachment = async (id: string): Promise<Uint8Array> => {
    if (!this.staging.has(id))
      throw new Error('An attachment is missing. Remove it and attach the file again.')
    if (this.staging.get(id)?.blobId?.startsWith('vault:')) {
      const bytes = this.encryption.vault.read('attachment:' + id)
      if (!bytes) throw new Error('The protected attachment is missing.')
      return bytes
    }
    return readFile(join(this.store.directory, 'attachments', id))
  }
  resumeDraft = async (accountId: string, messageId: string): Promise<Draft> => {
    const existing = [...this.localDrafts.values()].find(
      (d) => d.accountId === accountId && d.serverId === messageId,
    )
    if (existing) return existing
    const [message] = await this.guard(accountId, async (p, a) => {
      const [m] = await p.messages(a, [messageId], true)
      return [m && (await this.readMessage(p, a, m))]
    })
    if (!message?.keywords.$draft) throw new Error('This message is no longer a draft.')
    if (message.security && !['decrypted', 'signed'].includes(message.security.state))
      throw new Error(message.security.detail)
    const identities = await this.identities(accountId)
    const identity =
      identities.find((i) =>
        message.from.some((f) => f.email.toLowerCase() === i.email.toLowerCase()),
      ) || identities[0]
    if (!identity) throw new Error('No sending identity is available for this account.')
    const attachments = await this.stageRemoteAttachments(
      accountId,
      message.attachments || [],
      !!message.security?.encrypted,
    )
    const draft: Draft = {
      id: randomUUID(),
      accountId,
      identityId: identity.id,
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      html: message.html || '',
      text: message.text || '',
      attachments,
      updatedAt: new Date().toISOString(),
      status: 'synced',
      encryption: message.security?.encrypted ? 'encrypt' : undefined,
      encryptionRequired: !!message.security?.encrypted,
      serverId: message.id,
      serverFingerprint: draftFingerprint(message),
      references: message.references,
      inReplyTo: message.inReplyTo,
    }
    return this.saveDraft(draft)
  }
  saveDraft = (draft: Draft): Promise<Draft> => {
    const operation = this.draftWrites.then(() => this.saveDraftNow(draft))
    this.draftWrites = operation.catch(() => {})
    return operation
  }
  private async saveDraftNow(draft: Draft): Promise<Draft> {
    if (this.protectionTransition) throw new Error('Wait for the vault to finish locking.')
    this.account(draft.accountId)
    const old = this.localDrafts.get(draft.id)
    if (this.busyDrafts.has(draft.id) || old?.status === 'uncertain' || old?.status === 'sent')
      return old || draft
    if (old && old.updatedAt > draft.updatedAt) return old
    // Server revisions belong to the main process. An edit captured before a sync reply
    // must not restore an ID that we have already replaced and removed from the server.
    // Clearing the link after a conflict is the explicit “Keep both versions” action.
    if (
      old?.serverId &&
      old.accountId === draft.accountId &&
      !(old.errorKind === 'conflict' && !draft.serverId)
    )
      draft = {
        ...draft,
        serverId: old.serverId,
        serverFingerprint: old.serverFingerprint,
      }
    if (
      draft.encryption !== 'encrypt' &&
      (old?.encryption === 'encrypt' || draft.encryptionRequired) &&
      !draft.downgradeConfirmed
    )
      throw new Error('Confirm sending or saving this decrypted content without encryption first.')
    if (old?.encryption === 'encrypt' && draft.encryption !== 'encrypt')
      this.requireProtectedDraft(old)
    if (draft.encryption === 'encrypt') {
      if (!this.encryption.vault.unlocked)
        throw new Error('Unlock the encryption vault to save this protected draft.')
      draft = {
        ...draft,
        earlierPlaintext:
          draft.earlierPlaintext ||
          old?.earlierPlaintext ||
          (!!old && old.encryption !== 'encrypt') ||
          (!!draft.serverId && old?.encryption !== 'encrypt'),
      }
      for (const attachment of draft.attachments) {
        const staged = this.staging.get(attachment.id)
        if (!staged) throw new Error('An attachment is missing.')
        if (!staged.blobId?.startsWith('vault:')) {
          const bytes = await this.readStagedAttachment(attachment.id)
          await this.protectStagedAttachment(staged, bytes)
          await this.persistStaging()
          await rm(join(this.store.directory, 'attachments', attachment.id), { force: true })
        }
      }
      this.protectedLoaded.add(draft.id)
    }
    this.localDrafts.set(draft.id, draft)
    await this.persistDrafts()
    if (old?.encryption === 'encrypt' && draft.encryption !== 'encrypt') {
      await this.encryption.vault.put('draft:' + draft.id, undefined)
      this.protectedLoaded.delete(draft.id)
    }
    return draft
  }
  /** Uploads attachments for providers that reference server blobs. Others read staged files. */
  private async uploadDraft(draft: Draft): Promise<Draft> {
    const { provider, account } = this.provider(draft.accountId)
    const attachments: StagedAttachment[] = []
    for (const attachment of draft.attachments) {
      const staged = this.staging.get(attachment.id)
      if (!staged) throw new Error('An attachment is missing. Remove it and attach the file again.')
      if (!provider.capabilities.blobUpload) {
        attachments.push({ ...staged, cid: attachment.cid ?? staged.cid })
        continue
      }
      const data = await this.readStagedAttachment(attachment.id)
      const blobId = await provider.upload(account, data, staged.type)
      attachments.push({ ...staged, blobId })
    }
    return { ...draft, attachments }
  }
  syncDraft = async (input: Draft): Promise<Draft> => {
    if (this.protectionTransition) throw new Error('The vault is locking.')
    if (this.busyDrafts.has(input.id)) return this.localDrafts.get(input.id) || input
    input = await this.saveDraft(input)
    this.busyDrafts.add(input.id)
    let committed: Draft | undefined
    try {
      const { provider, account } = this.provider(input.accountId)
      const current = this.localDrafts.get(input.id)
      if (current && current.updatedAt > input.updatedAt) return current
      if (current && ['uncertain', 'sent'].includes(current.status)) return current
      if (input.serverId) {
        const [remote] = await this.serverMessages(
          provider,
          account,
          [input.serverId],
          true,
          input.encryption === 'encrypt',
        )
        if (!remote || !remote.keywords.$draft)
          throw new ProviderError(
            'conflict',
            'This draft was sent or removed in another client. Your local copy is safe; keep both versions to start a separate draft.',
          )
        if (
          remote &&
          input.serverFingerprint &&
          draftFingerprint(remote) !== input.serverFingerprint
        )
          throw new ProviderError(
            'conflict',
            'This draft changed in another client. Your local copy is safe; save it as a new draft to keep both versions.',
          )
      }
      const protectedMime =
        input.encryption === 'encrypt'
          ? await this.protectedMime(input, randomUUID() + '@inlark.local', true)
          : undefined
      const draft = protectedMime ? input : await this.uploadDraft(input)
      const serverId = await provider.createDraft(account, draft, undefined, protectedMime)
      const [remote] = await this.serverMessages(
        provider,
        account,
        [serverId],
        true,
        input.encryption === 'encrypt',
      )
      const saved: Draft = {
        ...draft,
        serverId,
        serverFingerprint: remote ? draftFingerprint(remote) : undefined,
        status: 'synced',
        error: undefined,
        errorKind: undefined,
      }
      committed = saved
      this.localDrafts.set(saved.id, saved)
      await this.persistDrafts()
      if (input.serverId && input.serverId !== serverId)
        await this.removePreviousDraft(provider, account, input)
      this.changed(account.id)
      return saved
    } catch (error) {
      const saved: Draft = {
        ...(committed || input),
        status: 'error',
        error: friendlyError(error),
        errorKind: draftErrorKind(error),
      }
      this.localDrafts.set(saved.id, saved)
      await this.persistDrafts()
      return saved
    } finally {
      this.busyDrafts.delete(input.id)
    }
  }
  /** Removes a replaced server draft only if nobody else changed it since it was read. */
  private async removePreviousDraft(provider: MailProvider, account: Account, draft: Draft) {
    const [remote] = await this.serverMessages(
      provider,
      account,
      [draft.serverId!],
      true,
      draft.encryption === 'encrypt',
    )
    const state = provider.getStateToken(account)
    if (!remote) return
    if (
      !remote.keywords.$draft ||
      !draft.serverFingerprint ||
      draftFingerprint(remote) !== draft.serverFingerprint
    )
      throw new ProviderError(
        'conflict',
        'The previous draft changed in another client and was preserved. Your new copy is saved.',
      )
    const result = await provider.update(account, {}, [draft.serverId!], state)
    if (result.failures.length)
      throw new Error('Your new draft is saved. The previous server copy could not be removed.')
  }
  private async completeDraft(draft: Draft) {
    // Keep a minimal tombstone so a stale renderer copy cannot reappear after a crash.
    this.localDrafts.set(draft.id, {
      id: draft.id,
      accountId: draft.accountId,
      identityId: draft.identityId,
      to: [],
      cc: [],
      bcc: [],
      subject: '',
      html: '',
      text: '',
      attachments: [],
      updatedAt: draft.updatedAt,
      status: 'sent',
    })
    await this.persistDrafts()
    if (draft.encryption === 'encrypt' && this.encryption.vault.unlocked)
      await this.encryption.vault.put('draft:' + draft.id, undefined)
    this.protectedLoaded.delete(draft.id)
    await this.releaseAttachments(draft)
  }
  private async releaseAttachments(draft: Draft) {
    for (const attachment of draft.attachments) {
      if (
        ![...this.localDrafts.values()].some((d) =>
          d.attachments.some((a) => a.id === attachment.id),
        )
      ) {
        await rm(join(this.store.directory, 'attachments', attachment.id), { force: true })
        if (this.staging.get(attachment.id)?.blobId?.startsWith('vault:'))
          await this.encryption.vault.putMany([
            ['attachment:' + attachment.id, undefined],
            ['attachment-meta:' + attachment.id, undefined],
          ])
        this.staging.delete(attachment.id)
      }
    }
    if (draft.attachments.length) await this.persistStaging()
  }
  private async deleteDraftLocal(id: string) {
    const draft = this.localDrafts.get(id)
    if (draft?.encryption === 'encrypt') {
      if (!this.encryption.vault.unlocked)
        throw new Error('Unlock the vault before deleting this draft.')
      await this.encryption.vault.put('draft:' + id, undefined)
      this.protectedLoaded.delete(id)
    }
    this.localDrafts.delete(id)
    if (draft) await this.releaseAttachments(draft)
  }
  deleteDraft = async (id: string) => {
    if (this.busyDrafts.has(id)) throw new Error('Wait for this draft to finish saving.')
    const draft = this.localDrafts.get(id)
    if (draft?.encryption === 'encrypt') this.requireProtectedDraft(draft)
    if (draft?.status === 'uncertain')
      throw new Error('Check this message’s delivery status before deleting the draft.')
    if (draft?.serverId) {
      const result = await this.guard(draft.accountId, async (p, a) => {
        const [remote] = await this.serverMessages(
          p,
          a,
          [draft.serverId!],
          true,
          draft.encryption === 'encrypt',
        )
        const state = p.getStateToken(a)
        // Discarding a local copy must never remove mail already sent or changed elsewhere.
        if (
          !remote?.keywords.$draft ||
          !draft.serverFingerprint ||
          draftFingerprint(remote) !== draft.serverFingerprint
        )
          return { updated: [], failures: [] }
        return p.update(a, {}, [draft.serverId!], state)
      })
      if (result.failures.length)
        throw new Error('The server draft could not be deleted. Your local draft is preserved.')
    }
    await this.deleteDraftLocal(id)
    await this.persistDrafts()
    await this.submission.forgetUnsent(id)
    this.changed()
  }
  deleteServerDraft = async (accountId: string, messageId: string) => {
    const linked = [...this.localDrafts.values()].find(
      (d) => d.accountId === accountId && d.serverId === messageId,
    )
    if (linked) return this.deleteDraft(linked.id)
    const result = await this.mutations.exclusive(accountId, () =>
      this.guard(accountId, async (p, a) => {
        const [message] = await p.messages(a, [messageId])
        const state = p.getStateToken(a)
        if (!message) return { updated: [], failures: [] }
        // Only a message that is still a draft may be removed; one sent meanwhile stays.
        if (!message.keywords.$draft) throw new Error('This message is no longer a draft.')
        return p.update(a, {}, [messageId], state)
      }),
    )
    if (result.failures.length) throw new Error('The server draft could not be deleted.')
    this.changed(accountId)
  }
  send = (draft: Draft) => this.submission.send(draft)
  holdSend = (draft: Draft) => this.submission.holdSend(draft)
  heldSends = () => this.submission.heldSends()
  cancelSend = (id: string) => this.submission.cancelSend(id)
  sendNow = (id: string) => this.submission.sendNow(id)
  hasHeldSends = () => this.submission.hasHeldSends()
  flushHeldSends = (timeout?: number) => this.submission.flushHeldSends(timeout)
  reconcile = (id: string) => this.submission.reconcile(id)
  submissions = () => this.submission.submissions()
  retrySentCopy = (id: string) => this.submission.retrySentCopy(id)
  recoverRejected = (id: string) => this.submission.recoverRejected(id)
  replaceUncertain = (id: string) => this.submission.replaceUncertain(id)
  dismissSubmission = (id: string) => this.submission.dismissSubmission(id)
  private requireProtectedDraft(draft: Draft) {
    if (
      draft.encryption === 'encrypt' &&
      (this.protectionTransition ||
        !this.encryption.vault.unlocked ||
        !this.protectedLoaded.has(draft.id))
    )
      throw new Error('Unlock the vault before recovering or changing this protected draft.')
  }
  stageAttachments = async (protectedDraft = false): Promise<StagedAttachment[]> => {
    const result = await dialog.showOpenDialog({
      title: 'Attach files',
      properties: ['openFile', 'multiSelections'],
    })
    if (result.canceled) return []
    if (this.protectionTransition) throw new Error('The vault is locking.')
    const directory = join(this.store.directory, 'attachments')
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const attachments: StagedAttachment[] = []
    const types: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.txt': 'text/plain',
      '.csv': 'text/csv',
      '.zip': 'application/zip',
      '.ics': 'text/calendar',
    }
    for (const path of result.filePaths) {
      const size = (await stat(path)).size
      if (size > 100_000_000) throw new Error('Files over 100 MB cannot be attached.')
      const a = {
        id: randomUUID(),
        name: basename(path),
        size,
        type: types[extname(path).toLowerCase()] || 'application/octet-stream',
      }
      if (protectedDraft) {
        await this.protectStagedAttachment(a, await readFile(path))
      } else {
        await copyFile(path, join(directory, a.id))
        await chmod(join(directory, a.id), 0o600)
      }
      this.staging.set(a.id, a)
      attachments.push(a)
    }
    await this.persistStaging()
    return attachments
  }
  private async attachmentBytes(accountId: string, attachment: Attachment): Promise<Uint8Array> {
    if (attachment.blobId.startsWith('decrypted:')) {
      const data = this.encryption.attachments.get(attachment.blobId)
      if (!this.encryption.vault.unlocked || data?.accountId !== accountId)
        throw new Error('Unlock and reopen this message to access its attachment.')
      return data.content
    }
    return this.guard(accountId, (p, a) => p.download(a, attachment))
  }
  attachment = async (accountId: string, attachment: Attachment, open: boolean): Promise<void> => {
    const result = await dialog.showSaveDialog({
      title: open ? 'Save and open attachment' : 'Save attachment',
      defaultPath: basename(attachment.name),
    })
    if (result.canceled || !result.filePath) return
    const bytes = await this.attachmentBytes(accountId, attachment)
    await writeFile(result.filePath, bytes, { mode: 0o600 })
    if (open) {
      const error = await shell.openPath(result.filePath)
      if (error) throw new Error('The file was saved, but no application could open it.')
    }
  }
  inlineImage = async (accountId: string, attachment: Attachment): Promise<string> => {
    if (!/^image\/(png|jpeg|gif|webp|avif)$/i.test(attachment.type) || attachment.size > 10_000_000)
      throw new Error('Unsupported inline image.')
    const bytes = await this.attachmentBytes(accountId, attachment)
    return 'data:' + attachment.type + ';base64,' + Buffer.from(bytes).toString('base64')
  }
  remoteImage = async (value: string, userInitiated = false): Promise<string | null> =>
    this.settings.remoteImages || (userInitiated && this.encryption.vault.unlocked)
      ? remoteImageData(value)
      : null
  senderAvatar = async (email: string): Promise<string | null> => {
    if (!this.settings.remoteImages) return null
    return this.senderAvatars.get(email)
  }
  unsubscribe = async (accountId: string, messageId: string) => {
    const [message] = await this.guard(accountId, async (p, a) => {
      const [m] = await p.messages(a, [messageId], true)
      return [m && (await this.readMessage(p, a, m))]
    })
    const info = message?.unsubscribe
    if (!info) throw new Error('This message has no supported unsubscribe method.')
    if (info.url.startsWith('mailto:')) return { kind: 'mailto' as const, url: info.url }
    if (info.oneClick) {
      const response = await publicFetch(info.url, {
        method: 'POST',
        body: 'List-Unsubscribe=One-Click',
        headersOnly: true,
      })
      if (response.status < 200 || response.status >= 300)
        throw new Error('The unsubscribe request failed. Try the link in the message.')
      return { kind: 'done' as const }
    }
    await this.openExternal(info.url)
    return { kind: 'browser' as const }
  }
  openExternal = async (value: string): Promise<void> => {
    const url = new URL(value)
    if (!['http:', 'https:', 'mailto:'].includes(url.protocol) || url.username || url.password)
      throw new Error('This link type is not supported.')
    if (url.protocol === 'mailto:') this.emit({ type: 'mailto', url: value })
    else await shell.openExternal(url.toString())
  }
  setSettings = async (settings: Settings) => {
    await this.store.write('settings', settings)
    if (!settings.remoteImages) this.senderAvatars.clear()
    if (this.settings.autoCopyAuth === false && settings.autoCopyAuth !== false) {
      // Re-enabling applies to future arrivals, including mail beyond the visible page.
      this.authentication.resumeFutureArrivals()
    }
    this.settings = settings
    return settings
  }
  diagnostics = async () =>
    JSON.stringify(
      {
        version: app.getVersion(),
        platform: process.platform,
        electron: process.versions.electron,
        secureStorage: secureStorageAvailable(),
        accounts: this.accounts.map((a, index) => ({
          index,
          protocol: a.protocol || 'jmap',
          status: a.status,
          outgoing: a.outgoingError ? 'error' : 'ok',
          indexing: a.indexing
            ? { indexed: a.indexing.indexed, total: a.indexing.total }
            : undefined,
        })),
        submissions: this.submission.diagnostics(),
        events: this.logs,
      },
      null,
      2,
    )
  /**
   * Checks a connection's accounts for new mail and changes, in the background. A request to check
   * again while a check runs leads to one more check right after it.
   */
  async refreshConnection(id: string) {
    if (this.refreshing.has(id)) {
      this.refreshAgain.add(id)
      return
    }
    this.refreshing.add(id)
    try {
      do {
        this.refreshAgain.delete(id)
        await withPriority('background', () => this.checkConnection(id))
      } while (this.refreshAgain.has(id) && !this.disposed && this.providers.has(id))
    } finally {
      this.refreshing.delete(id)
      this.refreshAgain.delete(id)
    }
  }
  private async checkConnection(id: string) {
    for (const account of this.accounts.filter((a) => a.connectionId === id)) {
      try {
        const { provider } = this.provider(account.id)
        const mailboxes = await provider.mailboxes(account)
        this.notifications.unread(account.id, mailboxes)
        const page = await provider.query(account, { view: 'inbox' }, 0, 25)
        const authMessages = page.items.flatMap((conversation) => conversation.messages)
        // A burst of normal mail must not hide an authentication email behind the first page.
        let tail = page
        if (
          this.authentication.since(account.id) !== undefined &&
          this.settings.autoCopyAuth !== false
        ) {
          const since = Math.max(this.authentication.since(account.id)!, Date.now() - 5 * 60_000)
          while (
            tail.next !== undefined &&
            tail.items.length &&
            Date.parse(tail.items.at(-1)!.receivedAt) >= since
          ) {
            const next = await provider.query(account, { view: 'inbox' }, tail.next, 25)
            authMessages.push(...next.items.flatMap((conversation) => conversation.messages))
            if (next.next !== undefined && next.next <= tail.next) break
            tail = next
          }
        }
        const arrivals = this.authentication.arrivals(
          account,
          authMessages,
          new Set(mailboxes.filter((box) => box.role === 'inbox').map((box) => box.id)),
        )
        const copiedThread = await this.authentication.copyIncoming(provider, account, arrivals)
        this.notifications.incoming(account, page.items, copiedThread)
        this.status(id, 'connected')
        // The window reloads only for something it doesn't show yet.
        const state = provider.getStateToken(account)
        const shape = JSON.stringify(
          mailboxes.map((b) => [b.id, b.name, b.parentId, b.role, b.rights]),
        )
        const reshaped = this.folderShapes.get(account.id) !== shape
        this.folderShapes.set(account.id, shape)
        if (!state || reshaped || this.reported.get(account.id) !== state) this.changed(account.id)
      } catch (error) {
        // A pause the server asked for is not an outage; the next check tries again.
        if (isProviderError(error, 'rateLimit')) {
          this.log('refresh-paused')
          break
        }
        this.status(id, needsUser(error) ? 'authentication' : 'offline', friendlyError(error))
      }
    }
  }
  private async syncPendingDrafts() {
    const pending = [...this.localDrafts.values()]
      .filter(
        (d) =>
          ['local', 'error'].includes(d.status) &&
          d.identityId &&
          d.errorKind !== 'conflict' &&
          !d.error?.includes('another client') &&
          this.accounts.some((a) => a.id === d.accountId && a.status === 'connected') &&
          Date.now() - Date.parse(d.updatedAt) > 2500,
      )
      .slice(0, 20)
    for (const draft of pending) {
      try {
        await this.syncDraft(draft)
      } catch {
        this.log('background-draft-sync-failed')
      }
    }
  }
  refresh = () => withPriority('background', () => this.refreshAll())
  private async refreshAll() {
    await Promise.allSettled(
      this.connections.map(async (c) => {
        const connected = this.accounts.some(
          (a) => a.connectionId === c.id && a.status === 'connected',
        )
        // Rediscover advertised endpoints after outages or session changes. Never replay writes.
        if (this.providers.has(c.id) && connected) {
          await this.refreshConnection(c.id)
          await this.submission.retrySentCopies(
            new Set(
              this.accounts
                .filter((account) => account.connectionId === c.id)
                .map((account) => account.id),
            ),
          )
        } else if (c.secret || c.localSecret || this.sessionSecrets.has(c.id))
          await this.reconnect(c.id)
      }),
    )
    await this.syncPendingDrafts()
  }
  dispose() {
    this.disposed = true
    this.submission.dispose()
    void this.encryption.lock()
    // A sign-in still waiting in the browser has nothing to come back to.
    this.options.microsoft?.dispose()
    if (this.timer) clearInterval(this.timer)
    if (this.indexingEmit) clearTimeout(this.indexingEmit)
    for (const provider of this.providers.values()) {
      provider.dispose()
      void provider.close?.()
    }
  }
}
