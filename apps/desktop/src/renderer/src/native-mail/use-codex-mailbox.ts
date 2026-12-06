import { useContext, useLayoutEffect, useRef } from 'react'
import { CodexMailboxBridge, collectCodexMail } from '../codex-mailbox'
import type { NativeMailClient, NativeMailProvider } from './contracts'

export function useCodexMailbox({
  client,
  provider,
  accountId,
  account,
  mailboxId,
  folder,
  available,
  open,
}: {
  client: NativeMailClient
  provider: NativeMailProvider
  accountId: string
  account: string
  mailboxId: string
  folder: string
  available: boolean
  open: (id: string) => void
}) {
  const bridge = useContext(CodexMailboxBridge)
  const register = bridge?.register
  const openRef = useRef(open)
  useLayoutEffect(() => {
    openRef.current = open
  })
  useLayoutEffect(() => {
    if (!available || !mailboxId || !register) return
    let current = true
    const isCurrent = () => current
    const unregister = register({
      account,
      provider,
      isCurrent,
      search: (plan) =>
        collectCodexMail(
          { client, provider, accountId, account, mailboxId, folder, isCurrent },
          plan,
        ),
      open: (id) => {
        if (current) openRef.current(id)
      },
    })
    return () => {
      current = false
      unregister()
    }
  }, [register, client, provider, accountId, account, mailboxId, folder, available])
}
