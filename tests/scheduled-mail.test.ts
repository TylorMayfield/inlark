import { expect, it } from 'vitest'
import {
  canCheckSent,
  findSentCheck,
  scheduledTime,
  type ScheduledEntry,
} from '../apps/desktop/src/renderer/src/scheduled-mail'

const at = new Date(2026, 11, 4, 10, 0).valueOf()
const message = (
  id: string,
  state: ScheduledEntry['state'] = 'queued',
  confirmedInSent = false,
): ScheduledEntry => ({
  id,
  state,
  confirmedInSent,
  identityId: 'gmail',
  recipients: { to: [{ email: 'test@example.test' }], cc: [], bcc: [] },
  subject: 'A message',
  body: 'Fixture only',
  sendAt: at,
})
it('validates a future local date and rejects invalid dates, offsets, and past times', () => {
  expect(scheduledTime('2026-12-04T10:00', at - 60_000)).toBe(at)
  expect(scheduledTime('2026-12-04T10:00', at - 4999)).toBeNull()
  expect(scheduledTime('2026-12-04T10:00', at)).toBeNull()
  expect(scheduledTime('2026-12-04T10:00-05:00', at - 60_000)).toBeNull()
  expect(scheduledTime('2026-11-31T10:00', 0)).toBeNull()
  expect(scheduledTime('2027-02-04T10:00', at)).toBeNull()
})
it('prioritizes one Sent check for uncertain sends, without checking the same ID repeatedly', () => {
  const accepted = message('accepted', 'submitted')
  const uncertain = message('uncertain', 'uncertain')
  const rows = [
    accepted,
    uncertain,
    message('confirmed', 'submitted', true),
    message('queued'),
    message('rejected', 'rejected'),
  ]
  expect(findSentCheck(rows, new Set())?.id).toBe('uncertain')
  expect(findSentCheck(rows, new Set(['uncertain']))?.id).toBe('accepted')
  expect(findSentCheck(rows, new Set(['accepted', 'uncertain']))).toBeUndefined()
  expect(rows.filter(canCheckSent)).toEqual([accepted, uncertain])
})
