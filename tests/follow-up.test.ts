import { expect, it } from 'vitest'
import type { FollowUp } from '../apps/desktop/src/renderer/src/jmap-native'
import {
  dueFollowUps,
  followUpDays,
  followUpMessageFilter,
} from '../apps/desktop/src/renderer/src/follow-up'

const make = (id: string, dueAt: number): FollowUp => ({
  id,
  emailId: 'mail-' + id,
  subject: id,
  from: [],
  receivedAt: null,
  dueAt,
  mode: 'follow_up',
})

it('accepts only whole follow-up days in the UI range', () => {
  expect(followUpDays(' 3 ')).toBe(3)
  expect(followUpDays('90')).toBe(90)
  for (const value of ['0', '91', '-1', '1.5', '1e1', '']) expect(followUpDays(value)).toBeNull()
})

it('surfaces overdue reminders in due order without rendering a duplicate message row', () => {
  const rows = [make('a', 2000), make('b', 1000), make('c', 3000)]
  const due = dueFollowUps(rows, 2000)
  expect(due.map((row) => row.id)).toEqual(['b', 'a'])
  expect(followUpMessageFilter([{ id: 'mail-a' }, { id: 'mail-c' }, { id: 'other' }], due)).toEqual(
    [{ id: 'mail-c' }, { id: 'other' }],
  )
})
