import { describe, expect, it, vi } from 'vitest'
import { activitySummary, MailActivity } from '../apps/desktop/src/renderer/src/mail-activity'

describe('mail undo offers', () => {
  it('reverses the most recently started change once, even if an older one finishes later', () => {
    const activity = new MailActivity()
    const first = vi.fn()
    const second = vi.fn()
    const a = activity.start({ accountId: 'one', text: 'Archiving' })
    const b = activity.start({ accountId: 'one', text: 'Trashing' })
    activity.offerUndo(a, first)
    activity.offerUndo(b, second)
    activity.finish(b, { state: 'success', text: 'Trashed' })
    activity.finish(a, { state: 'success', text: 'Archived' })
    activity.undoLatest('one')
    expect(second).toHaveBeenCalledOnce()
    expect(first).not.toHaveBeenCalled()
    activity.undoLatest('one')
    activity.undoLatest('one')
    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledOnce()
  })

  it('never reverses another account’s change and drops withdrawn offers', () => {
    const activity = new MailActivity()
    const undo = vi.fn()
    const id = activity.start({ accountId: 'one', text: 'Archiving' })
    activity.offerUndo(id, undo)
    activity.undoLatest('two')
    activity.withdrawUndo(id)
    activity.undoLatest('one')
    expect(undo).not.toHaveBeenCalled()
    expect(activitySummary(activity.getSnapshot(), 'one').undoable).toBeUndefined()
  })
})
