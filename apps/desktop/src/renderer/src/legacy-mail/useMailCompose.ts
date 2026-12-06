import type { Account, DesktopMailAPI, Draft, Message, Settings } from '@inlark/core'
import type { QueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { newMessageAccount } from '../compose-account'
import { messageText } from '../message-text'
import { composeDraft, type ComposeKind } from './compose-draft'

export function useMailCompose({
  accounts,
  settings,
  selectedAccountId,
  client,
  cache,
  openAccounts,
  notify,
  fail,
}: {
  accounts: Account[]
  settings: Settings
  selectedAccountId?: string
  client: Pick<DesktopMailAPI, 'identities' | 'stageRemoteAttachments'>
  cache: QueryClient
  openAccounts: () => void
  notify: (text: string, tone?: 'error' | 'info') => void
  fail: (cause: unknown) => void
}) {
  const [draft, setDraft] = useState<Draft>()
  async function compose(
    message?: Message,
    kind: ComposeKind = 'reply',
    partial: Partial<Draft> = {},
  ) {
    const id =
      message?.accountId ||
      newMessageAccount(accounts, selectedAccountId, settings.defaultAccountId)?.id
    if (!id) {
      if (accounts.length) openAccounts()
      return
    }
    try {
      const identities = await cache.fetchQuery({
        queryKey: ['identities', id],
        queryFn: () => client.identities(id),
      })
      if (!identities.length) {
        notify('This account has no permitted sending identities.', 'error')
        return
      }
      const next = composeDraft({
        accountId: id,
        identities,
        settings,
        message,
        kind,
        partial,
        body: message ? messageText(message) : '',
      })
      if (kind === 'forward' && message?.attachments?.length)
        next.attachments = (
          await client.stageRemoteAttachments(
            id,
            message.attachments,
            next.encryption === 'encrypt',
          )
        ).map((attachment) => ({ ...attachment, cid: undefined }))
      setDraft(next)
    } catch (cause) {
      fail(cause)
    }
  }
  return { draft, setDraft, compose }
}
