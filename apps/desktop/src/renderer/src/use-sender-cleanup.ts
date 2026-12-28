import { invoke } from '@tauri-apps/api/core'
import type { Invoke } from './native-mail/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

type Rule = {
  sender: string
  days: number
  keepUnread: boolean
  createdAt: number
  /** Whose mail it clears, when several accounts are combined. */
  accountId?: string
}
const cadence = 15 * 60_000

export function useSenderCleanup(
  accountId: string,
  enabled: boolean,
  idle: boolean,
  onMoved?: (count: number) => void,
  call: Invoke = invoke,
) {
  const movedFeedback = useRef(onMoved)
  movedFeedback.current = onMoved
  const [rules, setRules] = useState<Rule[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const running = useRef(false)
  const nextCheck = useRef(0)
  const scope = useRef('')
  scope.current = enabled ? accountId : ''
  const clearFeedback = useCallback(() => {
    setStatus('')
    setError('')
  }, [])
  const refetch = useCallback(async () => {
    if (!enabled || !accountId) return
    setError('')
    try {
      const result = await call<Rule[]>('gmail_cleanup_list', { accountId })
      if (scope.current === accountId) setRules(result)
    } catch {
      if (scope.current === accountId) setError('Could not load saved sender rules.')
    }
  }, [accountId, enabled, call])

  useEffect(() => {
    nextCheck.current = 0
    setRules(null)
    setStatus('')
    setError('')
    void refetch()
  }, [refetch])

  const run = useCallback(
    async (manual = false) => {
      if (
        !enabled ||
        !rules?.length ||
        !idle ||
        running.current ||
        (!manual && Date.now() < nextCheck.current)
      )
        return
      running.current = true
      nextCheck.current = Date.now() + cadence
      setBusy(true)
      setError('')
      try {
        const moved = await call<number>('gmail_cleanup_tick', { accountId })
        if (scope.current !== accountId) return
        if (moved) {
          setRevision((n) => n + 1)
          movedFeedback.current?.(moved)
        }
        if (manual || moved) setStatus('')
      } catch (err) {
        if (scope.current === accountId)
          setError(typeof err === 'string' ? err : 'Could not complete the sender cleanup check.')
      } finally {
        running.current = false
        setBusy(false)
      }
    },
    [accountId, enabled, idle, rules, call],
  )

  useEffect(() => {
    if (!enabled || !idle || !rules?.length) return
    const runWhenDue = () => void run()
    const timer = window.setInterval(runWhenDue, 60_000)
    window.addEventListener('focus', runWhenDue)
    runWhenDue()
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', runWhenDue)
    }
  }, [enabled, idle, rules, run])

  async function modify(
    command: 'gmail_cleanup_add' | 'gmail_cleanup_remove',
    args: Record<string, string | boolean | number>,
  ) {
    if (!enabled || running.current || !rules) return false
    running.current = true
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const next = await call<Rule[]>(command, { accountId, ...args })
      if (scope.current !== accountId) return false
      // Saving a rule should check existing mail immediately, even when a
      // previous check has already started the normal background cadence.
      nextCheck.current = 0
      setRules(next)
      setStatus(command === 'gmail_cleanup_add' ? 'Sender rule added.' : 'Sender rule removed.')
      return true
    } catch (err) {
      if (scope.current === accountId)
        setError(typeof err === 'string' ? err : 'Could not save the sender rule.')
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { rules, busy, status, error, revision, run, modify, refetch, clearFeedback }
}
export type SenderCleanup = ReturnType<typeof useSenderCleanup>

/** One account's rules out of several. New ones are only for that account. */
export function cleanupIn(cleanup: SenderCleanup, accountId?: string): SenderCleanup {
  return accountId
    ? {
        ...cleanup,
        rules: cleanup.rules?.filter((rule) => rule.accountId === accountId) ?? null,
        modify: (command, args) => cleanup.modify(command, { ...args, account: accountId }),
      }
    : cleanup
}
