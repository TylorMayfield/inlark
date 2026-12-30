import type { ZephyrCase, ZephyrFolder, ZephyrOutcome, ZephyrTest } from './contracts'
import { matches } from './model'

/** A place in the folder list: a project, a folder, or the test cases outside any folder. */
export type ZephyrPlace = {
  key: string
  name: string
  /** The folders above it, such as "Checkout / Cards". */
  path: string
  depth: number
  /** Test cases in it, including the folders below. */
  count: number
}

const placeOf = (item: ZephyrCase) =>
  item.folder === null ? `none:${item.project}` : `folder:${item.folder}`
const numeric = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

/** The folders in the order Zephyr shows them, each right after the one it is in. */
export function places(folders: ZephyrFolder[], cases: ZephyrCase[]): ZephyrPlace[] {
  const own = new Map<string, number>()
  for (const item of cases) own.set(placeOf(item), (own.get(placeOf(item)) ?? 0) + 1)
  const projects = [...new Set([...folders, ...cases].map((item) => item.project))].sort(numeric)
  const known = new Set(folders.map((folder) => folder.id))
  const below = new Map<number | null, ZephyrFolder[]>()
  for (const folder of [...folders].sort((a, b) => a.index - b.index || numeric(a.name, b.name))) {
    // A folder whose parent can't be found still has test cases to show.
    const parent = folder.parent !== null && known.has(folder.parent) ? folder.parent : null
    below.set(parent, [...(below.get(parent) ?? []), folder])
  }
  const found: ZephyrPlace[] = []
  const seen = new Set<number>()
  const add = (folder: ZephyrFolder, depth: number, above: string): number => {
    if (seen.has(folder.id)) return 0
    seen.add(folder.id)
    const path = above ? `${above} / ${folder.name}` : folder.name
    const place = { key: `folder:${folder.id}`, name: folder.name, path, depth, count: 0 }
    found.push(place)
    place.count = own.get(place.key) ?? 0
    for (const child of below.get(folder.id) ?? []) place.count += add(child, depth + 1, path)
    return place.count
  }
  for (const project of projects) {
    const shared = projects.length > 1
    const whole = { key: `project:${project}`, name: project, path: project, depth: 0, count: 0 }
    if (shared) found.push(whole)
    const depth = shared ? 1 : 0
    const above = shared ? project : ''
    const inside = folders.filter((folder) => folder.project === project)
    for (const folder of below.get(null) ?? [])
      if (folder.project === project) whole.count += add(folder, depth, above)
    // Folders that are inside each other have no top to start from.
    for (const folder of inside) whole.count += add(folder, depth, above)
    const loose = own.get(`none:${project}`)
    if (loose) {
      const name = 'No folder'
      found.push({
        key: `none:${project}`,
        name,
        path: shared ? `${project} / ${name}` : name,
        depth,
        count: loose,
      })
      whole.count += loose
    }
  }
  return found
}

/** The keys of a place and everything below it. */
export function within(all: ZephyrPlace[], key: string): Set<string> | null {
  const start = all.findIndex((place) => place.key === key)
  if (start < 0) return null
  const end = all.findIndex((place, index) => index > start && place.depth <= all[start]!.depth)
  return new Set(all.slice(start, end < 0 ? undefined : end).map((place) => place.key))
}

export const facets = [
  { id: 'last', label: 'Last result' },
  { id: 'state', label: 'Status' },
  { id: 'priority', label: 'Priority' },
  { id: 'owner', label: 'Owner' },
  { id: 'label', label: 'Label' },
] as const
export type ZephyrFacet = (typeof facets)[number]['id']
/** The chosen values. A test case fits a facet when it has any of them. */
export type ZephyrFilters = Partial<Record<ZephyrFacet, string[]>>

const outcomes: Record<ZephyrOutcome, string> = {
  fail: 'Failed',
  blocked: 'Blocked',
  active: 'In progress',
  other: 'Other result',
  pass: 'Passed',
  todo: 'No result',
}
const outcomeOrder = Object.keys(outcomes)

/** What a test case has for a facet, as value and label. An empty value stands for nothing. */
function has(item: ZephyrCase, facet: ZephyrFacet): [string, string][] {
  switch (facet) {
    case 'last': {
      const outcome = item.last?.outcome ?? 'todo'
      return [[outcome, outcomes[outcome]]]
    }
    case 'state':
      return [[item.state ?? '', item.state ?? 'No status']]
    case 'priority':
      return [[item.priority ?? '', item.priority ?? 'No priority']]
    case 'owner':
      return [[item.owner?.id ?? '', item.owner?.me ? 'You' : (item.owner?.name ?? 'No owner')]]
    case 'label':
      return item.labels.length ? item.labels.map((label) => [label, label]) : [['', 'No label']]
  }
}

function fits(item: ZephyrCase, filters: ZephyrFilters, except?: ZephyrFacet) {
  return facets.every(({ id }) => {
    const wanted = id === except ? undefined : filters[id]
    return !wanted?.length || has(item, id).some(([value]) => wanted.includes(value))
  })
}

export const isFiltered = (filters: ZephyrFilters) =>
  Object.values(filters).some((values) => values?.length)

export function filterCases(
  cases: ZephyrCase[],
  text: string,
  filters: ZephyrFilters,
  inside: Set<string> | null,
  except?: ZephyrFacet,
) {
  const words = text.trim()
  return cases.filter(
    (item) =>
      (!inside || inside.has(placeOf(item))) &&
      fits(item, filters, except) &&
      (!words || matches(words, item.name, item.key, ...item.labels)),
  )
}

export type ZephyrOption = { value: string; label: string; count: number }
/** What can be chosen for a facet, counted among the test cases it would choose from. */
export function options(
  cases: ZephyrCase[],
  facet: ZephyrFacet,
  chosen: string[] = [],
): ZephyrOption[] {
  const found = new Map<string, ZephyrOption>()
  for (const item of cases)
    for (const [value, label] of has(item, facet)) {
      const option = found.get(value)
      if (option) option.count++
      else found.set(value, { value, label, count: 1 })
    }
  // A choice that no longer matches anything can still be taken back.
  for (const value of chosen)
    if (!found.has(value))
      found.set(value, { value, label: outcomes[value as ZephyrOutcome] ?? value, count: 0 })
  return [...found.values()].sort((a, b) =>
    facet === 'last'
      ? outcomeOrder.indexOf(a.value) - outcomeOrder.indexOf(b.value)
      : Number(!a.value) - Number(!b.value) ||
        Number(b.label === 'You') - Number(a.label === 'You') ||
        numeric(a.label, b.label),
  )
}

export type ZephyrRow =
  { place: ZephyrPlace; count: number } | { item: ZephyrCase; place: ZephyrPlace }

/** Folder headings with their test cases, as one list that can be drawn a piece at a time. */
export function libraryRows(all: ZephyrPlace[], cases: ZephyrCase[]): ZephyrRow[] {
  const by = new Map<string, ZephyrCase[]>()
  for (const item of cases) {
    const group = by.get(placeOf(item))
    if (group) group.push(item)
    else by.set(placeOf(item), [item])
  }
  return all.flatMap((place): ZephyrRow[] => {
    const group = by.get(place.key)
    if (!group) return []
    group.sort((a, b) => numeric(a.key, b.key))
    return [{ place, count: group.length }, ...group.map((item) => ({ item, place }))]
  })
}

/** A result recorded just now is also the last one of its test case. */
export function recordLast<T extends ZephyrCase>(item: T, test: ZephyrTest): T {
  if (item.key !== test.case || test.status.outcome === 'todo') return item
  if (item.lastAt && test.ended && item.lastAt > test.ended) return item
  return { ...item, last: test.status, lastAt: test.ended }
}
