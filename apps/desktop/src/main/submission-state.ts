import {
  ProviderError,
  connectionErrorCodes,
  type Account,
  type Address,
  type Draft,
  type DraftErrorKind,
  type OutgoingMessage,
  type SendResult,
} from '@inlark/core'
import { randomUUID } from 'node:crypto'

export type SubmissionJournal = {
  draftId: string
  accountId: string
  /** JMAP: the server email being submitted. */
  emailId?: string
  /** The Message-ID of this attempt, without angle brackets. */
  messageId?: string
  envelope?: OutgoingMessage['envelope']
  /** The prepared MIME is stored beside the journal until its Sent copy is filed. */
  mime?: boolean
  subject?: string
  /**
   * `held` waits out the undo window; nothing has left the device. `unsent` is a held message
   * that inlark closed on before it left, kept so the user notices it was never sent.
   */
  state:
    'held' | 'unsent' | 'preparing' | 'submitting' | 'sent' | 'partial' | 'uncertain' | 'rejected'
  /** When a held message leaves. */
  sendAt?: string
  accepted?: string[]
  rejected?: { email: string; reason: string }[]
  /**
   * Only for providers that file their own Sent copy. `appending` is written before APPEND, so
   * a crash in between is recovered as `uncertain` and reconciled by Message-ID before retrying.
   */
  sentCopy?: 'pending' | 'appending' | 'uncertain' | 'failed' | 'filed' | 'server' | 'dismissed'
  sentCopyError?: string
  /** The user has seen and resolved this attempt. */
  dismissed?: boolean
  at: string
}
/** Attempts that ended with nothing sent, so the same draft may be sent again. */
export const resendable: SubmissionJournal['state'][] = ['rejected', 'unsent']
/** Errors that prove nothing left for recipients during submission. */
export const definiteSubmissionCodes = [
  'submissionRejected',
  'authentication',
  'imapDisabled',
  'outgoingDisabled',
  'outgoingAuthentication',
  'outgoingNetwork',
  'outgoingCertificate',
  'tls',
  'certificate',
  'capability',
  'mailboxes',
  'submission',
  'unsupported',
  'identity',
]
export const draftErrorKind = (error: unknown): DraftErrorKind | undefined =>
  error instanceof ProviderError
    ? error.code === 'outgoingAuthentication' || error.code === 'outgoingDisabled'
      ? 'outgoingAuthentication'
      : error.code === 'certificate' || error.code === 'outgoingCertificate'
        ? 'certificate'
        : error.code === 'submissionRejected'
          ? 'rejected'
          : error.code === 'conflict'
            ? 'conflict'
            : connectionErrorCodes.includes(error.code) || error.code === 'outgoingNetwork'
              ? 'connection'
              : undefined
    : error instanceof Error && error.message.includes('another client')
      ? 'conflict'
      : undefined

/** A unique Message-ID per attempt, on the domain of the address the message is from. */
export function messageIdFor(account: Account, identityId: string) {
  const email = account.aliases?.find((a) => a.id === identityId)?.email || account.email
  const domain = email
    .split('@')[1]
    ?.toLowerCase()
    .replace(/[^a-z0-9.-]/g, '')
  return randomUUID() + '@' + (domain || 'inlark.invalid')
}
export function rejectedAddresses(draft: Draft, journal: SubmissionJournal): Address[] {
  const refused = new Set((journal.rejected || []).map((r) => r.email.toLowerCase()))
  return [...draft.to, ...draft.cc, ...draft.bcc].filter((a) => refused.has(a.email.toLowerCase()))
}
export function sendResult(journal: SubmissionJournal, draft?: Draft): SendResult {
  const pending = ['pending', 'appending', 'uncertain', 'failed'].includes(journal.sentCopy || '')
  if (journal.state === 'partial') {
    const rejected = draft ? rejectedAddresses(draft, journal) : []
    return {
      status: 'partial',
      message:
        'Sent to some recipients. ' +
        (journal.rejected?.length || rejected.length) +
        ' refused the message.' +
        (pending ? ' Sent copy pending.' : ''),
      rejected,
      sentCopy: pending ? 'pending' : 'filed',
    }
  }
  return {
    status: 'sent',
    message: pending ? 'Message sent. Sent copy pending.' : 'Message sent.',
    sentCopy: pending ? 'pending' : 'filed',
  }
}
