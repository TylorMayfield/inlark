import { describe, expect, it } from 'vitest'
import {
  continuousPage,
  type ListWindow,
} from '../apps/desktop/src/renderer/src/native-mail/inbox/continuous-list'
import type { NativeMessage } from '../apps/desktop/src/renderer/src/jmap-native'

const row = (index: number, id = `m${index}`): NativeMessage => ({
  id,
  threadId: `t${index}`,
  threadSize: 1,
  subject: `Row ${index}`,
  hasAttachment: false,
  keywords: {},
})
/** Rows `from` onward of a list missing `gone`, as the provider would return them at `position`. */
const fetchRows = (position: number, count: number, gone: number[] = []) => {
  const rows: NativeMessage[] = []
  for (let index = 0; rows.length < position + count; index++)
    if (!gone.includes(index)) rows.push(row(index))
  return rows.slice(position)
}
const window = (
  page: number,
  options: { gone?: number[]; hidden?: number[]; size?: number; updatedAt?: number } = {},
): ListWindow => {
  const fetched = fetchRows(page * 30, options.size ?? 60, options.gone)
  const shown = fetched.filter((message) => !options.hidden?.includes(Number(message.id.slice(1))))
  return {
    page,
    shown: { position: page * 30, total: 1000, emails: shown },
    fetched: fetched.length,
    updatedAt: options.updatedAt ?? 1,
    endsList: false,
  }
}
const ids = (windows: ListWindow[], page: number) =>
  continuousPage(windows, page, 30)
    ?.emails.slice(0, 30)
    .map((message) => Number(message.id.slice(1)))
const range = (from: number, to: number, skip: number[] = []) =>
  Array.from({ length: to - from }, (_, index) => from + index).filter(
    (index) => !skip.includes(index),
  )

describe('continuous list pages', () => {
  it('shows a page as fetched when no earlier page is saved', () => {
    expect(ids([window(1)], 1)).toEqual(range(30, 60))
  })

  it('moves the next page up while a removal on the page before is still pending', () => {
    const first = window(0, { hidden: [3] })
    const second = window(1, { hidden: [3] })
    expect(ids([first, second], 0)).toEqual(range(0, 31, [3]))
    expect(ids([first, second], 1)).toEqual(range(31, 61))
  })

  it('neither repeats nor skips rows once the provider has caught up with only some pages', () => {
    const first = window(0, { hidden: [3] })
    const caughtUp = window(1, { gone: [3], updatedAt: 2 })
    expect(ids([first, caughtUp], 1)).toEqual(range(31, 61))
  })

  it('keeps a page in place after the removal is confirmed and its saved window is old', () => {
    const confirmed = window(0, { gone: [3], updatedAt: 2 })
    const old = window(1)
    expect(ids([confirmed, old], 1)).toEqual(range(31, 61))
  })

  it('follows removals through several pages', () => {
    const windows = [window(0, { hidden: [0, 5] }), window(1), window(2)]
    expect(ids(windows, 1)).toEqual(range(32, 62))
    expect(ids(windows, 2)).toEqual(range(62, 92))
  })

  it('fills a page from the next rows when every row on the page before leaves', () => {
    const everything = range(0, 30)
    const windows = [window(0, { hidden: everything }), window(1, { hidden: everything })]
    expect(ids(windows, 0)).toEqual(range(30, 60))
    expect(ids(windows, 1)).toEqual(range(60, 90))
  })

  it('counts a conversation once when windows show it through different messages', () => {
    const first = window(0)
    first.shown.emails[29] = row(29, 'reply-29')
    const second = window(1, { updatedAt: 2 })
    second.shown.emails.unshift(row(29, 'reply-29'))
    second.shown.emails.pop()
    expect(ids([first, second], 1)).toEqual(range(30, 60))
  })

  it('uses the newest window saved for a page', () => {
    const old = window(0, { size: 30 })
    const newer = window(0, { hidden: [1], updatedAt: 2 })
    expect(ids([old, newer, window(1)], 1)).toEqual(range(31, 61))
  })

  it('stops joining at a page whose window does not reach the next one', () => {
    const gap = { ...window(0, { size: 20 }) }
    expect(ids([gap, window(1)], 1)).toEqual(range(30, 60))
  })
  it('does not bring back a row a newer window shows has gone elsewhere', () => {
    const older = window(0)
    const fresh = window(1, { gone: [35], updatedAt: 2 })
    expect(ids([older, fresh], 1)).toEqual(range(30, 61, [35]))
  })

  it('drops a row an older later window still lists once a newer earlier window lacks it', () => {
    const fresh = window(0, { gone: [40], updatedAt: 2 })
    const older = window(1)
    expect(ids([fresh, older], 1)).toEqual(range(30, 61, [40]))
  })

  it('agrees on page boundaries however far back the saved pages go', () => {
    const windows = Array.from({ length: 13 }, (_, page) => window(page, { hidden: [0] }))
    const tenth = ids(windows, 10)!
    const eleventh = ids(windows, 11)!
    expect(tenth.at(-1)! + 1).toBe(eleventh[0])
    expect(eleventh).toEqual(range(331, 361))
  })

  it('aligns windows by position when every row they shared has gone', () => {
    const older = window(0)
    const fresh = window(1, { gone: range(30, 90), updatedAt: 2 })
    expect(ids([older, fresh], 1)).toEqual(range(90, 120))
  })

  it('drops older rows past the end of the list a fresh window reports', () => {
    const older = window(0)
    const last = window(1, { size: 25, updatedAt: 2 })
    last.shown.total = 55
    last.endsList = true
    expect(ids([older, last], 1)).toEqual(range(30, 55))
  })

  it('does not let an older later window extend a list a fresher window shows ending sooner', () => {
    const fresh = window(0, { size: 55, updatedAt: 2 })
    fresh.shown.total = 55
    fresh.endsList = true
    const older = window(1)
    expect(ids([fresh, older], 1)).toEqual(range(30, 55))
    const short = window(0, { size: 30, updatedAt: 2 })
    short.shown.total = 30
    short.endsList = true
    expect(ids([short, older], 1)).toEqual([])
  })

  it('does not take a total lowered by pending removals for the end of the list', () => {
    const hidden = range(30, 60)
    const first = window(0, { hidden })
    const second = window(1, { hidden })
    second.shown.total = 70
    const third = window(2)
    expect(ids([first, second, third], 2)).toEqual(range(90, 120))
  })

  it('shows a page before it loads from the rows the page before it fetched', () => {
    expect(ids([window(0)], 1)).toEqual(range(30, 60))
    const shown = continuousPage([window(0)], 1, 30)
    expect(shown?.position).toBe(30)
    expect(shown?.total).toBe(1000)
  })

  it('shows what is known of an unloaded page while rows above it are leaving', () => {
    expect(ids([window(0, { hidden: [3] }), window(1, { hidden: [3] })], 2)).toEqual(range(61, 90))
    expect(ids([window(0, { hidden: [3] })], 1)).toEqual(range(31, 60))
  })

  it('has nothing to show for an unloaded page without the page before it', () => {
    expect(continuousPage([], 1, 30)).toBeUndefined()
    expect(continuousPage([window(0)], 2, 30)).toBeUndefined()
    expect(continuousPage([window(0, { size: 30 })], 1, 30)).toBeUndefined()
  })
})
