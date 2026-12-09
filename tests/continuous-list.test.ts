import { describe, expect, it } from 'vitest'
import type { NativeMessage } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import {
  continuousPage,
  type ListWindow,
} from '../apps/desktop/src/renderer/src/native-mail/inbox/continuous-list'

const original = Array.from({ length: 200 }, (_, index) => index)
// Conversation 100 as it stands after a new reply lifts it to the top.
const replied = [100, ...original.filter((id) => id !== 100)]

const message = (id: number) =>
  ({ id: `m${id}`, threadId: `t${id}`, threadSize: 1 }) as NativeMessage

const saved = (page: number, list: number[], updatedAt: number): ListWindow => {
  const position = page * 30
  const emails = list.slice(position, position + 60).map(message)
  return {
    page,
    shown: { position, total: list.length, emails },
    fetched: emails.length,
    updatedAt,
    endsList: false,
  }
}

const thirdPage = (windows: ListWindow[]) =>
  continuousPage(windows, 2, 30)?.emails.map((email) => email.id)
const ids = (list: number[]) => list.map((id) => `m${id}`)

describe('continuousPage', () => {
  it('keeps a later page whole when an older copy still holds a conversation that has jumped up', () => {
    const shown = thirdPage([saved(0, replied, 3), saved(1, original, 1), saved(2, original, 2)])
    expect(shown).toHaveLength(60)
    expect(new Set(shown).size).toBe(60)
    expect(shown).not.toContain('m100')
  })

  it('keeps a later page whole when a conversation has dropped back down the list', () => {
    const shown = thirdPage([saved(0, replied, 1), saved(1, replied, 1), saved(2, original, 2)])
    expect(shown).toEqual(ids(original.slice(60, 120)))
  })
})
