import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { dueFollowUps } from '../../follow-up'
import type { FollowUp } from '../contracts'
import { useNativeMailServices } from '../runtime'

export function useFollowUps({
  accountId,
  enabled,
  disconnectingNow,
  notify,
}: {
  accountId: string
  enabled: boolean
  disconnectingNow: RefObject<boolean>
  notify: (text: string) => void
}) {
  const { followUp: gmailFollowUp } = useNativeMailServices()
  const notification = useRef(notify)
  useLayoutEffect(() => {
    notification.current = notify
  })
  const [followUps, setFollowUps] = useState<FollowUp[]>([])
  const [followUpNow, setFollowUpNow] = useState(Date.now)
  const [followUpBusy, setFollowUpBusy] = useState(false)
  const [followUpNote, setFollowUpNote] = useState('')
  const followLock = useRef(false)
  const checkedFollowUps = useRef(new Set<string>())
  const checkAfter = useRef(0)

  useEffect(() => {
    if (!enabled || !accountId) return
    let stopped = false
    async function sync() {
      if (stopped || disconnectingNow.current || followLock.current) return
      followLock.current = true
      const now = Date.now()
      setFollowUpNow(now)
      try {
        let next = await gmailFollowUp.list(accountId)
        if (stopped) return
        setFollowUps(next)
        const pending = dueFollowUps(next, now).find(
          (entry) => entry.mode === 'waiting_reply' && !checkedFollowUps.current.has(entry.id),
        )
        if (pending && now >= checkAfter.current) {
          checkedFollowUps.current.add(pending.id)
          checkAfter.current = now + 30_000
          try {
            next = await gmailFollowUp.check(accountId, pending.id)
            if (!stopped) setFollowUps(next)
          } catch {
            // Lack of an exact, eligible reply never clears a reminder.
          }
        }
      } catch {
        if (!stopped) setFollowUpNote('Could not load saved reminders. No reminders were cleared.')
      } finally {
        followLock.current = false
      }
    }
    void sync()
    const interval = window.setInterval(() => void sync(), 15_000)
    return () => {
      stopped = true
      window.clearInterval(interval)
    }
  }, [enabled, accountId, gmailFollowUp])

  async function followAction(
    action: () => Promise<FollowUp[]>,
    outcome: string | ((next: FollowUp[]) => string),
  ) {
    if (followLock.current || disconnectingNow.current) {
      setFollowUpNote('Follow-ups are updating. Try again in a moment.')
      return false
    }
    followLock.current = true
    setFollowUpBusy(true)
    try {
      const next = await action()
      setFollowUps(next)
      setFollowUpNow(Date.now())
      setFollowUpNote('')
      notification.current(typeof outcome === 'string' ? outcome : outcome(next))
      return true
    } catch {
      setFollowUpNote('Could not update this reminder. It may still be saved.')
      notification.current('Could not update this reminder. Check Follow-ups before trying again.')
      return false
    } finally {
      setFollowUpBusy(false)
      followLock.current = false
    }
  }

  return {
    entries: followUps,
    now: followUpNow,
    busy: followUpBusy,
    note: followUpNote,
    act: followAction,
    forgetChecked: (id: string) => checkedFollowUps.current.delete(id),
  }
}
