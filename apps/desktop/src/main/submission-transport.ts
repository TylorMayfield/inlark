import {
  ProviderError,
  draftFingerprint,
  type Account,
  type Draft,
  type MailProvider,
  type Message,
  type OutgoingMessage,
} from '@inlark/core'

/** A captured provider session keeps preparation and old-draft cleanup on the same connection. */
export interface SubmissionSession {
  account: Account
  clientSentCopy: boolean
  prepare: (draft: Draft, messageId: string) => Promise<{ draft: Draft; outgoing: OutgoingMessage }>
  removePreviousDraft: (draft: Draft) => Promise<void>
}

export interface SubmissionTransport {
  session: (accountId: string) => SubmissionSession
  submit: (
    accountId: string,
    outgoing: OutgoingMessage,
    identityId: string,
  ) => ReturnType<MailProvider['submit']>
  sentCopy: (
    accountId: string,
  ) => ((outgoing: OutgoingMessage) => Promise<'filed' | 'server'>) | undefined
  submissionExists: (accountId: string, outgoing: OutgoingMessage) => Promise<boolean>
}

interface TransportPorts {
  provider: (accountId: string) => { provider: MailProvider; account: Account }
  guard: <T>(
    accountId: string,
    task: (provider: MailProvider, account: Account) => Promise<T>,
  ) => Promise<T>
  serverMessages: (
    provider: MailProvider,
    account: Account,
    ids: string[],
    body: boolean,
    encrypted: boolean,
  ) => Promise<Message[]>
  protectedMime: (draft: Draft, messageId: string) => Promise<Uint8Array | undefined>
  uploadDraft: (draft: Draft) => Promise<Draft>
  removePreviousDraft: (provider: MailProvider, account: Account, draft: Draft) => Promise<void>
}

/** Adapts provider, encryption and upload operations without owning submission state. */
export function createSubmissionTransport(ports: TransportPorts): SubmissionTransport {
  return {
    session(accountId) {
      const { provider, account } = ports.provider(accountId)
      return {
        account,
        clientSentCopy: provider.capabilities.sentCopy === 'client',
        async prepare(draft, messageId) {
          if (draft.serverId) {
            const [remote] = await ports.serverMessages(
              provider,
              account,
              [draft.serverId],
              true,
              draft.encryption === 'encrypt',
            )
            if (!remote || !remote.keywords.$draft)
              throw new ProviderError(
                'conflict',
                'This draft was sent or removed in another client. Review it before creating a separate draft.',
              )
            if (draftFingerprint(remote) !== draft.serverFingerprint)
              throw new ProviderError(
                'conflict',
                'This draft changed in another client. Save a separate copy before sending.',
              )
          }
          const protectedMime = await ports.protectedMime(draft, messageId)
          const uploaded = protectedMime ? draft : await ports.uploadDraft(draft)
          return {
            draft: uploaded,
            outgoing: await provider.prepareSubmission(account, uploaded, messageId, protectedMime),
          }
        },
        removePreviousDraft: (draft) => ports.removePreviousDraft(provider, account, draft),
      }
    },
    submit: (accountId, outgoing, identityId) =>
      ports.guard(accountId, (provider, account) => provider.submit(account, outgoing, identityId)),
    sentCopy(accountId) {
      const { provider, account } = ports.provider(accountId)
      const file = provider.fileSentCopy
      return file ? (outgoing) => file.call(provider, account, outgoing) : undefined
    },
    submissionExists: (accountId, outgoing) =>
      ports.guard(accountId, (provider, account) => provider.submissionExists(account, outgoing)),
  }
}
