import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { findSentCheck, scheduleHorizon } from '../../scheduled-mail'
import type { ScheduledEntry, ScheduledMessage, StoredDraft } from '../contracts'
import { useNativeMailServices } from '../runtime'

/** Owns queue polling, serialization and draft handoff; navigation stays with the workspace. */
export function useScheduledMail({
  accountId,
  senders = [accountId],
  enabled,
  sendBusy,
  disconnectingNow,
  notify,
  fail,
  onSubmitted,
  onQueued,
}: {
  accountId: string
  /** The accounts a message can be sent from, when several are combined. */
  senders?: readonly string[]
  enabled: boolean
  sendBusy: boolean
  disconnectingNow: RefObject<boolean>
  notify: (text: string) => void
  /** Reports a problem that stays until dismissed. */
  fail: (text: string) => void
  onSubmitted: () => void
  onQueued: () => void
}) {
  const { schedule: gmailSchedule, drafts: gmailDrafts } = useNativeMailServices()
  const callbacks = useRef({ notify, fail, onSubmitted, onQueued })
  useLayoutEffect(() => {
    callbacks.current = { notify, fail, onSubmitted, onQueued }
  })
  const [scheduleEntries, setScheduleEntries] = useState<ScheduledEntry[]>([])
  const scheduled = useRef<ScheduledEntry[]>([])
  const scheduleLock = useRef(false)
  const [scheduleBusy, setScheduleBusy] = useState(false)
  const [scheduleError, setScheduleError] = useState('')
  const [scheduleReady, setScheduleReady] = useState(false)
  const nextSentCheck = useRef(0)
  const sentChecked = useRef(new Set<string>())
  const queuedCount = scheduleEntries.filter((entry) => entry.state === 'queued').length

  function updateSchedule(next: ScheduledEntry[]) {
    const previous = scheduled.current
    if (
      next.some(
        (entry) =>
          entry.state === 'submitted' &&
          !previous.some((old) => old.id === entry.id && old.state === 'submitted'),
      )
    ) {
      callbacks.current.onSubmitted()
    }
    scheduled.current = next
    setScheduleEntries(next)
    setScheduleReady(true)
  }

  useEffect(() => {
    if (!enabled || !accountId) return
    let stopped = false
    let lastRead = 0
    const sync = async (processDue: boolean) => {
      if (stopped || disconnectingNow.current || scheduleLock.current || sendBusy) return
      scheduleLock.current = true
      try {
        let entries = processDue
          ? await gmailSchedule.tick(accountId)
          : await gmailSchedule.list(accountId)
        if (stopped) return
        lastRead = Date.now()
        updateSchedule(entries)
        setScheduleError('')
        const overdue = entries.some(
          (entry) => entry.state === 'queued' && entry.sendAt <= Date.now(),
        )
        const check = overdue ? undefined : findSentCheck(entries, sentChecked.current)
        if (check && Date.now() >= nextSentCheck.current) {
          sentChecked.current.add(check.id)
          nextSentCheck.current = Date.now() + 15_000
          try {
            entries = await gmailSchedule.reconcile(accountId, check.id)
            if (!stopped) updateSchedule(entries)
          } catch {
            // Sent lookup is best-effort. It must never make a send retryable.
          }
        }
      } catch {
        if (!stopped) setScheduleError('Could not read the saved queue. It has not been cleared.')
      } finally {
        scheduleLock.current = false
      }
    }
    // Reopen from disk and process overdue work on a timer. The native queue owns
    // the clock, ordering, and crash-safe claim before any SMTP call.
    void sync(false)
    const interval = window.setInterval(() => {
      const now = Date.now()
      const due = scheduled.current.some((entry) => entry.state === 'queued' && entry.sendAt <= now)
      if (due || now < lastRead || now - lastRead >= 15_000) void sync(due)
    }, 2000)
    return () => {
      stopped = true
      window.clearInterval(interval)
    }
  }, [enabled, accountId, gmailSchedule, sendBusy])

  // UI changes and polling share a lock so an older snapshot cannot overwrite a
  // more recent mutation. The native store also locks across app instances.
  async function scheduleAction(action: () => Promise<ScheduledEntry[]>, checkedId?: string) {
    if (disconnectingNow.current || scheduleLock.current) {
      callbacks.current.notify('Scheduled mail is updating. Try again in a moment.')
      return
    }
    scheduleLock.current = true
    setScheduleBusy(true)
    try {
      const next = await action()
      updateSchedule(next)
      setScheduleError('')
      if (checkedId) {
        sentChecked.current.add(checkedId)
        callbacks.current.notify(
          next.some((entry) => entry.id === checkedId && entry.confirmedInSent)
            ? 'Found the message in Gmail Sent.'
            : 'No matching message in Gmail Sent yet. inlark did not resend it.',
        )
      } else callbacks.current.notify('')
    } catch {
      callbacks.current.fail(
        checkedId
          ? 'Could not check Gmail Sent. inlark did not resend the message.'
          : 'Could not update Scheduled. Check the queue before trying again.',
      )
    } finally {
      setScheduleBusy(false)
      scheduleLock.current = false
    }
  }

  async function addScheduled(value: ScheduledMessage, expected?: StoredDraft) {
    const now = Date.now()
    if (
      !senders.includes(value.accountId) ||
      value.sendAt < now + 5000 ||
      value.sendAt > now + scheduleHorizon ||
      disconnectingNow.current ||
      scheduleLock.current
    )
      return false
    scheduleLock.current = true
    try {
      const next = await gmailSchedule.add(value)
      updateSchedule(next)
      setScheduleError('')
      callbacks.current.notify('Message saved in Scheduled.')
      if (expected) {
        try {
          await gmailDrafts.clear(value.accountId, expected.id, false, expected.draft)
        } catch {
          callbacks.current.fail(
            'Message saved in Scheduled, but the compose draft was kept. Do not send the same copy twice.',
          )
        }
      }
      callbacks.current.onQueued()
      return true
    } finally {
      scheduleLock.current = false
    }
  }

  return {
    entries: scheduleEntries,
    busy: scheduleBusy,
    error: scheduleError,
    ready: scheduleReady,
    queuedCount,
    isUpdating: () => scheduleLock.current,
    add: addScheduled,
    cancel: (id: string) => scheduleAction(() => gmailSchedule.cancel(accountId, id)),
    remove: (id: string) => scheduleAction(() => gmailSchedule.remove(accountId, id)),
    reconcile: (id: string) => scheduleAction(() => gmailSchedule.reconcile(accountId, id), id),
  }
}
