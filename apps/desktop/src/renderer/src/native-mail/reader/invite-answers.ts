import { friendlyError } from '@inlark/core'
import {
  answerFile,
  compareVersions,
  type CalendarInvite,
  type InviteAnswer,
  type InviteVersion,
} from '../../calendar-invite'
import type { MailActivity } from '../../mail-activity'
import type { NativeGmailClient } from '../contracts'

const storageKey = 'inlark.invite-answers.v1'
const maxSaved = 500
/** The same time a sent email waits. */
export const answerDelay = 5000

type Saved = { id: string; answer: InviteAnswer; version: InviteVersion }
export type AnswerState = {
  answer: InviteAnswer
  /** The activity that can still undo it, while it waits or is on its way. */
  sending?: number
  current: boolean
}

const valid = (value: unknown): value is Saved => {
  const saved = value as Saved | null
  return (
    typeof saved?.id === 'string' &&
    ['accepted', 'declined'].includes(saved.answer) &&
    Number.isSafeInteger(saved.version?.sequence) &&
    typeof saved.version.stamp === 'string'
  )
}

/**
 * Answers given to invites. It outlives the open email, because an answer waits a moment before it
 * is sent and the person may have moved on by then.
 */
export class InviteAnswers {
  private saved: Saved[] | undefined
  private sending = new Map<string, { answer: InviteAnswer; activityId: number }>()
  private revision = 0
  private listeners = new Set<() => void>()

  constructor(private storage: () => Pick<Storage, 'getItem' | 'setItem'>) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  getSnapshot = () => this.revision

  private id = (accountId: string, invite: CalendarInvite) =>
    `${accountId}:${invite.key}${invite.occurrenceIds.join()}`
  private changed() {
    this.revision++
    for (const listener of this.listeners) listener()
  }
  private list() {
    if (this.saved) return this.saved
    try {
      const data: unknown = JSON.parse(this.storage().getItem(storageKey) ?? '[]')
      this.saved = Array.isArray(data) ? data.filter(valid) : []
    } catch {
      this.saved = []
    }
    return this.saved
  }
  private remember(entry: Saved) {
    this.saved = [...this.list().filter(({ id }) => id !== entry.id), entry].slice(-maxSaved)
    try {
      this.storage().setItem(storageKey, JSON.stringify(this.saved))
    } catch {
      // The answer was still sent; it is only forgotten when inlark closes.
    }
  }

  /** An answer to an earlier version is not current: the organizer is asking again. */
  state(accountId: string, invite: CalendarInvite): AnswerState | undefined {
    const id = this.id(accountId, invite)
    const sending = this.sending.get(id)
    if (sending) return { answer: sending.answer, sending: sending.activityId, current: true }
    const saved = this.list().find((entry) => entry.id === id)
    return (
      saved && {
        answer: saved.answer,
        current: compareVersions(saved.version, invite.version) >= 0,
      }
    )
  }

  /** Waits so it can be undone, then sends once. `restore` puts the calendar back on undo. */
  send({
    gmail,
    activity,
    accountId,
    mailbox = accountId,
    invite,
    answer,
    restore,
  }: {
    gmail: Pick<NativeGmailClient, 'answerInvite'>
    activity: MailActivity
    /** The account the answer goes out from. */
    accountId: string
    /** Where its progress and undo show, when that account is one of several on screen. */
    mailbox?: string
    invite: CalendarInvite
    answer: InviteAnswer
    restore?: () => void
  }) {
    const { reply } = invite
    const id = this.id(accountId, invite)
    if (!reply || this.sending.has(id)) return
    const word = answer === 'accepted' ? 'Accepted' : 'Declined'
    const activityId = activity.start({
      accountId: mailbox,
      subject: invite.title,
      text: `${answer === 'accepted' ? 'Accepting' : 'Declining'} the invite…`,
    })
    this.sending.set(id, { answer, activityId })
    this.changed()
    const finish = () => {
      this.sending.delete(id)
      this.changed()
    }
    const failed = (text: string, detail: string) =>
      activity.finish(activityId, { state: 'error', text, detail })
    const deliver = async () => {
      activity.withdrawUndo(activityId)
      try {
        const result = await gmail.answerInvite(
          accountId,
          reply.to,
          `${word}: ${invite.title}`.replace(/\p{Cc}+/gu, ' '),
          `${reply.from} has ${answer} the invitation to “${invite.title}”.`,
          answerFile(reply, answer),
        )
        if (result.status === 'submitted') {
          this.remember({ id, answer, version: invite.version })
          activity.finish(activityId, {
            state: 'success',
            text: `${word}. ${reply.to} was told.`,
          })
        } else if (result.status === 'uncertain')
          failed(
            'Your answer may not have been sent.',
            'Gmail didn’t confirm it. Check Sent before you answer again.',
          )
        else failed('Your answer wasn’t sent.', 'Gmail refused it. The organizer hasn’t been told.')
      } catch (cause) {
        failed(
          'Your answer wasn’t sent.',
          friendlyError(cause, 'The organizer hasn’t been told. Open the email to try again.'),
        )
      }
      finish()
    }
    const timer = setTimeout(() => void deliver(), answerDelay)
    activity.offerUndo(activityId, () => {
      clearTimeout(timer)
      activity.discard(activityId)
      try {
        restore?.()
      } catch {
        // The calendar has changed since, so it is left as it is. Nothing was sent.
      }
      finish()
    })
  }
}

export const inviteAnswers = new InviteAnswers(() => localStorage)
