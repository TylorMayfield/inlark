import { expect, it } from 'vitest'
import {
  advanceSchedule,
  scheduledOutcome,
  scheduledTime,
  type ScheduledEntry,
} from '../apps/desktop/src/renderer/src/scheduled-mail'

const at = new Date(2026, 11, 4, 10, 0).valueOf()
const message = (
  id: number,
  state: ScheduledEntry['state'] = 'queued',
  overrides: Partial<ScheduledEntry> = {},
): ScheduledEntry => ({
  id,
  state,
  accountId: 'gmail-a',
  identityId: 'gmail',
  recipients: { to: [{ email: 'test@example.test' }], cc: [], bcc: [] },
  subject: 'A message',
  body: 'Fixture only',
  sendAt: at,
  ...overrides,
})

it('validates the local date and avoids scheduling out of range or in the past', () => {
  expect(scheduledTime('2026-12-04T10:00', at - 60_000)).toBe(at)
  expect(scheduledTime('2026-12-04T10:00', at)).toBeNull()
  expect(scheduledTime('2026-12-04T10:00-05:00', at - 60_000)).toBeNull()
  expect(scheduledTime('2026-11-31T10:00', 0)).toBeNull()
  expect(scheduledTime('2027-02-04T10:00', at)).toBeNull()
})

it('claims only the first due message for the connected account, and never repeats a claim', () => {
  const queue = [message(9), message(3), message(1, 'queued', { accountId: 'gmail-b' })]
  expect(advanceSchedule(queue, at - 1, 'gmail-a', false).due).toBeUndefined()
  const first = advanceSchedule(queue, at, 'gmail-a', false)
  expect(first.due?.id).toBe(3)
  expect(first.entries.find((entry) => entry.id === 3)?.state).toBe('sending')
  expect(advanceSchedule(first.entries, at + 1000, 'gmail-a', true).due).toBeUndefined()
  expect(advanceSchedule(first.entries, at + 1000, 'gmail-a', false).due?.id).toBe(9)
})

it('does not retry a cancelled, rejected, uncertain or missed submission', () => {
  const queue = [
    message(1, 'cancelled'),
    message(2, 'rejected'),
    message(3, 'uncertain'),
    message(4),
  ]
  const result = advanceSchedule(queue, at + 120_000, 'gmail-a', false)
  expect(result.entries.map(({ state }) => state)).toEqual([
    'cancelled',
    'rejected',
    'uncertain',
    'missed',
  ])
  expect(result.due).toBeUndefined()
  expect(scheduledOutcome()).toBe('uncertain')
  expect(scheduledOutcome({ status: 'submitted', emailId: null, sentCopy: 'unknown' })).toBe(
    'submitted',
  )
})
