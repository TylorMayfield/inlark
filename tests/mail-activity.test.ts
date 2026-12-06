import { describe, expect, it, vi } from 'vitest'
import { activitySummary, MailActivity } from '../apps/desktop/src/renderer/src/mail-activity'

describe('persistent footer activity', () => {
  it('keeps pending work and confirmations until explicitly cleared, with independent out-of-order results', () => {
    const activity = new MailActivity()
    const listener = vi.fn()
    activity.subscribe(listener)
    const one = activity.start({ accountId: 'one', text: 'Moving to Trash…' })
    const two = activity.start({ accountId: 'one', text: 'Adding star…' })
    activity.finish(two, { state: 'success', text: 'Star added.', detail: 'Confirmed by Gmail.' })
    expect(activitySummary(activity.getSnapshot(), 'one').current?.id).toBe(one)
    activity.dismiss(one)
    expect(activity.getSnapshot()).toHaveLength(2)
    activity.finish(one, { state: 'success', text: 'Message moved to Trash.' })
    expect(activity.getSnapshot().every((entry) => entry.state === 'success')).toBe(true)
    expect(activitySummary(activity.getSnapshot(), 'one').current?.text).toBe(
      'Message moved to Trash.',
    )
    activity.clear()
    expect(activity.getSnapshot()).toEqual([])
    expect(listener).toHaveBeenCalled()
  })

  it('keeps failures visible ahead of later successful or pending actions', () => {
    const activity = new MailActivity()
    const failed = activity.start({ accountId: 'one', text: 'Moving to Trash…' })
    activity.finish(failed, {
      state: 'error',
      text: 'Couldn’t check whether 1 conversation moved to Trash.',
      affectedSubjects: ['Travel plans'],
    })
    const success = activity.start({ accountId: 'one', text: 'Adding star…' })
    activity.finish(success, { state: 'success', text: 'Star added.' })
    activity.start({ accountId: 'one', text: 'Marking as read…' })
    expect(activitySummary(activity.getSnapshot(), 'one')).toMatchObject({
      pending: 1,
      errors: 1,
      current: { id: failed, affectedSubjects: ['Travel plans'] },
    })
    activity.dismiss(failed)
    expect(activitySummary(activity.getSnapshot(), 'one').errors).toBe(0)
  })

  it('isolates account activity and never clears a pending operation', () => {
    const activity = new MailActivity()
    const pending = activity.start({ accountId: 'one', text: 'Pending' })
    const done = activity.start({ accountId: 'two', text: 'Pending' })
    activity.finish(done, { state: 'success', text: 'Done' })
    activity.clear('one')
    expect(activity.getSnapshot()).toHaveLength(2)
    expect(activitySummary(activity.getSnapshot(), 'one').entries.map((entry) => entry.id)).toEqual(
      [pending],
    )
    activity.clear('two')
    expect(activity.getSnapshot().map((entry) => entry.id)).toEqual([pending])
  })

  it('bounds routine history while retaining long-running work and unresolved errors', () => {
    const activity = new MailActivity()
    const pending = activity.start({ text: 'Slow operation' })
    const failed = activity.start({ text: 'Failed operation' })
    activity.finish(failed, { state: 'error', text: 'Not confirmed' })
    for (let index = 0; index < 40; index++) {
      const id = activity.start({ text: 'Pending' })
      activity.finish(id, { state: 'success', text: 'Confirmed' })
    }
    expect(activity.getSnapshot()).toHaveLength(32)
    expect(activity.getSnapshot().map((entry) => entry.id)).toEqual(
      expect.arrayContaining([pending, failed]),
    )
  })
})
