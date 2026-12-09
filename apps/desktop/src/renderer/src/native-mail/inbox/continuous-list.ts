import type { NativeList, NativeMessage } from '../contracts'

/** One saved window of a list: the rows of `page` onward, as the window shows them. */
export type ListWindow = {
  page: number
  /** The window as shown: pending changes applied. */
  shown: NativeList
  /** How many rows the provider returned, before pending changes hid any. */
  fetched: number
  updatedAt: number
  /** Whether the provider's own reply reached the end of the list, before pending changes. */
  endsList: boolean
}

/** A row of the joined list, with when the window it came from was loaded. */
type Placed = { message: NativeMessage; identity: string; updatedAt: number }

/**
 * A grouped row stands for its conversation, whichever message represents it now; a reply can
 * change that between windows loaded at different times. Ungrouped rows are single messages.
 */
const rowIdentity = (message: NativeMessage) =>
  message.threadSize != null ? `thread:${message.threadId}` : `message:${message.id}`

type Shared = { index: number; joined: number }

/**
 * The shared rows that can line two windows up: the most of them that keep the same order in both.
 * A conversation that moved between the loads, by a new reply or by losing its latest message,
 * is out of order with the rest, and lining up on it would drop or skip everything in between.
 * Between equally long choices, the rows nearest where the positions put them win.
 */
function anchors(shared: Shared[], expected: number): Shared[] {
  type Chain = { row: Shared; length: number; distance: number; previous?: Chain }
  const better = (a: Chain, b?: Chain) =>
    !b || a.length > b.length || (a.length === b.length && a.distance < b.distance)
  const chains: Chain[] = []
  let best: Chain | undefined
  for (const row of shared) {
    let previous: Chain | undefined
    for (const chain of chains)
      if (chain.row.joined < row.joined && better(chain, previous)) previous = chain
    const chain = {
      row,
      previous,
      length: (previous?.length ?? 0) + 1,
      distance: (previous?.distance ?? 0) + Math.abs(row.joined - row.index - expected),
    }
    chains.push(chain)
    if (better(chain, best)) best = chain
  }
  const result: Shared[] = []
  for (let chain = best; chain; chain = chain.previous) result.unshift(chain.row)
  return result
}

/**
 * Adds the window of the next page to the rows joined so far. Where the two overlap, the one
 * loaded more recently decides which rows are there and in what order, so a row that has left
 * since an older load is not brought back, and a row new since then is not lost.
 */
function join(rows: Placed[], window: ListWindow, base: number): Placed[] {
  const incoming = window.shown.emails.map((message) => ({
    message,
    identity: rowIdentity(message),
    updatedAt: window.updatedAt,
  }))
  const at = new Map(rows.map((row, index) => [row.identity, index]))
  const shared = anchors(
    incoming.flatMap((row, index) =>
      at.has(row.identity) ? [{ index, joined: at.get(row.identity)! }] : [],
    ),
    window.shown.position - base,
  )
  if (!shared.length) {
    // No row anchors the two, as when every overlapping row has gone: align them by position.
    const known = new Set(rows.map((row) => row.identity))
    const overlap = Math.min(rows.length, base + rows.length - window.shown.position)
    if (overlap <= 0) return [...rows, ...incoming.filter((row) => !known.has(row.identity))]
    const covered = rows.slice(rows.length - overlap)
    if (covered.every((row) => window.updatedAt >= row.updatedAt))
      return [...rows.slice(0, rows.length - overlap), ...incoming]
    return [...rows, ...incoming.slice(overlap).filter((row) => !known.has(row.identity))]
  }
  const last = shared[shared.length - 1]
  const start = shared[0].joined
  const overlap = rows.slice(start)
  const incomingIsNewer = window.updatedAt >= Math.max(...overlap.map((row) => row.updatedAt))
  if (incomingIsNewer) {
    // The new window covers everything joined from its first shared row on, unless it ends
    // there: then the joined rows after its last shared row lie beyond what it saw.
    const reachesPast = window.endsList || last.index < incoming.length - 1
    const kept = reachesPast ? [] : rows.slice(last.joined + 1)
    // A conversation that jumped up stays where a load newer than this one put it.
    const jumped = new Set(
      rows
        .slice(0, start)
        .filter((row) => row.updatedAt > window.updatedAt)
        .map((row) => row.identity),
    )
    const placed = incoming.filter((row) => !jumped.has(row.identity))
    const known = new Set(placed.map((row) => row.identity))
    return [
      ...rows.slice(0, start).filter((row) => !known.has(row.identity)),
      ...placed,
      ...kept.filter((row) => !known.has(row.identity)),
    ]
  }
  // The joined rows are newer: they decide the overlap, and the window adds only what lies past
  // it, less as many rows as the joined list already holds past their last shared row.
  const beyond = rows.length - 1 - last.joined
  const known = new Set(rows.map((row) => row.identity))
  const tail = incoming
    .slice(last.index + 1)
    .slice(beyond)
    .filter((row) => !known.has(row.identity))
  // Details of a shared row come from whichever load is newest.
  const updated = rows.map((row) => {
    const shown = incoming.find((candidate) => candidate.identity === row.identity)
    return shown && shown.updatedAt > row.updatedAt ? shown : row
  })
  return [...updated, ...tail]
}

/**
 * One page of a list, cut from the saved windows of the pages before it joined into one sequence.
 *
 * Each window fetches rows past its page, and rows hidden from one page are refilled from the next
 * ones down. Taken alone, a later page would still start where the provider last put it, so it
 * would repeat rows an earlier page now shows, or skip rows once the provider has caught up.
 * Joining the windows, with each conversation once, keeps every page a continuous slice of one
 * list as mail leaves it, whether each window was loaded before or after the change.
 */
export function continuousPage(
  windows: readonly ListWindow[],
  page: number,
  pageSize: number,
): NativeList | undefined {
  const newest = new Map<number, ListWindow>()
  for (const window of windows) {
    const saved = newest.get(window.page)
    if (!saved || window.updatedAt > saved.updatedAt) newest.set(window.page, window)
  }
  const target = newest.get(page)
  // A page not loaded yet is cut from the windows before it, which fetch rows past their pages.
  const last = target ? page : page - 1
  if (!newest.has(last)) return undefined
  // Earlier windows join while each one reaches the start of the next. Every later page joins
  // the same earlier windows, so neighbouring pages always agree on where each one starts.
  let first = last
  while (first > 0) {
    const before = newest.get(first - 1)
    const next = newest.get(first)!
    if (!before || before.shown.position + before.fetched < next.shown.position) break
    first--
  }
  if (target && first === page) return target.shown
  let rows: Placed[] = []
  const start = newest.get(first)!.shown.position
  // When the newest load to reach the end of the list was made; nothing older may extend it.
  let endKnownAt = -Infinity
  for (let current = first; current <= last; current++) {
    const window = newest.get(current)!
    const joined = join(rows, window, start)
    const before = new Set(rows.map((row) => row.identity))
    rows = window.updatedAt < endKnownAt ? joined.filter((row) => before.has(row.identity)) : joined
    if (window.endsList) endKnownAt = Math.max(endKnownAt, window.updatedAt)
  }
  const offset = (page - first) * pageSize
  const emails = rows.slice(offset).map((row) => row.message)
  if (target) return { ...target.shown, emails }
  if (!emails.length) return undefined
  const { total } = newest.get(last)!.shown
  return { position: start + offset, total, emails }
}
