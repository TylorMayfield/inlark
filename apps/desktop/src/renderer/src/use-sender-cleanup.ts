import { invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useRef, useState } from 'react'

type Rule = { sender: string; days: number; keepUnread: boolean; createdAt: number }
const cadence = 15 * 60_000

export function useSenderCleanup(
  accountId: string,
  enabled: boolean,
  idle: boolean,
  onMoved?: (count: number) => void,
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
      const result = await invoke<Rule[]>('gmail_cleanup_list', { accountId })
      if (scope.current === accountId) setRules(result)
    } catch {
      if (scope.current === accountId) setError('Could not load saved sender rules.')
    }
  }, [accountId, enabled])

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
        const moved = await invoke<number>('gmail_cleanup_tick', { accountId })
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
    [accountId, enabled, idle, rules],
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
      const next = await invoke<Rule[]>(command, { accountId, ...args })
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
