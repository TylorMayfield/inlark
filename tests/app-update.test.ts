import { afterEach, describe, expect, it, vi } from 'vitest'
import { beforeRestart, readyToRestart } from '../apps/desktop/src/renderer/src/before-restart'
import { MailActivity } from '../apps/desktop/src/renderer/src/mail-activity'
// @ts-expect-error The script has no types.
import { buildNumber, updateIdentity } from '../scripts/update-mac.mjs'

describe('restarting to update', () => {
  const added: (() => void)[] = []
  afterEach(() => {
    for (const remove of added.splice(0)) remove()
    vi.useRealTimers()
  })

  it('restarts only when every open screen has saved its work', async () => {
    expect(await readyToRestart()).toBe(true)
    const last = vi.fn(() => true as const)
    let answer: true | string = 'Save the event first.'
    added.push(
      beforeRestart(async () => answer),
      beforeRestart(last),
    )
    expect(await readyToRestart()).toBe('Save the event first.')
    expect(last).not.toHaveBeenCalled()
    answer = true
    expect(await readyToRestart()).toBe(true)
    expect(last).toHaveBeenCalled()
  })

  it('notices work that was reopened while another screen was saving', async () => {
    let reopened = false
    added.push(
      beforeRestart(() => !reopened || 'Your message is still open.'),
      beforeRestart(async () => {
        reopened = true
        return true
      }),
    )
    expect(await readyToRestart()).toBe('Your message is still open.')
  })

  it('waits for a message on its way, but not forever', async () => {
    vi.useFakeTimers()
    const activity = new MailActivity()
    expect(await activity.settled(1000)).toBe(true)
    const id = activity.start({ text: 'Sending message…' })
    const sent = activity.settled(1000)
    activity.finish(id, { state: 'success', text: 'Message sent.' })
    expect(await sent).toBe(true)

    activity.start({ text: 'Sending message…' })
    const stuck = activity.settled(1000)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await stuck).toBe(false)
  })
})

describe('building an update', () => {
  const list = [
    `  1) ${'A'.repeat(40)} "Apple Development: Sam (AAAA)"`,
    `  2) ${'B'.repeat(40)} "Developer ID Application: Sam (BBBB)"`,
    `  3) ${'B'.repeat(40)} "Developer ID Application: Sam (BBBB)"`,
  ].join('\n')

  it('signs with the one Developer ID certificate, and never without', () => {
    expect(updateIdentity(list)).toBe('B'.repeat(40))
    expect(updateIdentity(list, 'Apple Development: Sam (AAAA)')).toBe('A'.repeat(40))
    expect(() => updateIdentity('0 valid identities found')).toThrow('No Developer ID')
    expect(() =>
      updateIdentity(`${list}\n  4) ${'C'.repeat(40)} "Developer ID Application: Sam (CCCC)"`),
    ).toThrow('Several')
  })

  it('numbers builds in the order they were made', () => {
    expect(buildNumber(new Date('2026-12-31T09:05:00Z'))).toBe('2026.1231.905')
    expect(buildNumber(new Date('2027-01-01T00:00:00Z'))).toBe('2027.101.0')
  })
})
