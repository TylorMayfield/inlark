import type { JiraPlace, JiraReleaseName } from './contracts'
import { samePlace, type JiraPlaces } from './model'

/**
 * Teams name the same release differently, and Jira keeps every project's releases apart. The
 * person can say which belong together. That stays on this device; Jira knows nothing of it.
 */
export type JiraBundle = {
  name: string
  /** Names as Jira has them. The first one identifies the bundle. */
  releases: string[]
}
export type JiraBundles = {
  together: JiraBundle[]
  /** Pairs the person keeps separate, so they aren't suggested again. */
  apart: [string, string][]
}
/** One release in the list: a single one, or several combined by the person. */
export type JiraReleaseEntry = JiraReleaseName & { id: string; parts: string[] }

export const bundleLimit = 20
const apartLimit = 500

const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((name) => typeof name === 'string' && !!name)

export function savedBundles(saved: string | null): JiraBundles {
  try {
    const { together, apart } = JSON.parse(saved ?? '') as JiraBundles
    return {
      together: (Array.isArray(together) ? together : []).filter(
        (bundle) =>
          typeof bundle?.name === 'string' &&
          !!bundle.name &&
          isNames(bundle.releases) &&
          bundle.releases.length > 1,
      ),
      apart: (Array.isArray(apart) ? apart : []).filter(
        (pair) => isNames(pair) && pair.length === 2,
      ),
    }
  } catch {
    return { together: [], apart: [] }
  }
}

export const bundleOf = ({ together }: JiraBundles, release: string) =>
  together.find((bundle) => bundle.releases.includes(release))

/** Where a release is shown, which is with the ones it was combined with. */
export function releasePlace(bundles: JiraBundles, release: string): Required<JiraPlace> {
  const bundle = bundleOf(bundles, release)
  return {
    kind: 'release',
    id: bundle?.releases[0] ?? release,
    name: bundle?.name ?? release,
  }
}
export const resolvePlace = <T extends JiraPlace>(bundles: JiraBundles, place: T): T =>
  place.kind === 'release' && place.id ? { ...place, ...releasePlace(bundles, place.id) } : place

const isApart = ({ apart }: JiraBundles, a: string[], b: string[]) =>
  apart.some(([x, y]) => (a.includes(x) && b.includes(y)) || (a.includes(y) && b.includes(x)))

export function keepApart(bundles: JiraBundles, a: string[], b: string[]): JiraBundles {
  const pairs = a.flatMap((x) =>
    b.filter((y) => x !== y && !isApart(bundles, [x], [y])).map((y): [string, string] => [x, y]),
  )
  return { ...bundles, apart: [...bundles.apart, ...pairs].slice(-apartLimit) }
}

/**
 * Combines `next`, in place of the bundle that held `before`. Fewer than two separates it.
 * Whatever was offered or in there and got left out isn't suggested for it again.
 */
export function changeBundle(
  bundles: JiraBundles,
  before: string[],
  next: JiraBundle,
  offered: string[] = [],
): JiraBundles {
  const changed: JiraBundles = {
    together: bundles.together.filter(
      ({ releases }) => !releases.some((name) => before.includes(name)),
    ),
    apart: bundles.apart.filter(
      ([a, b]) => !(next.releases.includes(a) && next.releases.includes(b)),
    ),
  }
  if (next.releases.length < 2) return keepApart(changed, before, before)
  const left = [...new Set([...before, ...offered])].filter((name) => !next.releases.includes(name))
  return keepApart(
    { ...changed, together: [...changed.together, { ...next, name: next.name.trim() }] },
    left,
    next.releases,
  )
}

/** Keeps the open and starred releases pointing at the right place after a change. */
export function movePlaces(
  places: JiraPlaces,
  bundles: JiraBundles,
  before: string[],
  next: string[],
): JiraPlaces {
  const move = <T extends JiraPlace>(place: T): T =>
    resolvePlace(
      bundles,
      // The bundle itself stays starred when the release that identified it is taken out.
      place.kind === 'release' && place.id === before[0] && before.length > 1 && next.length > 1
        ? { ...place, id: next[0]! }
        : place,
    )
  const starred = places.starred.map(move)
  return {
    open: places.open && move(places.open),
    starred: starred.filter(
      (place, index) => starred.findIndex((other) => samePlace(other, place)) === index,
    ),
  }
}

/** The releases Jira names, with combined ones as a single entry. */
export function releaseEntries(
  releases: JiraReleaseName[],
  bundles: JiraBundles,
): JiraReleaseEntry[] {
  const entries: JiraReleaseEntry[] = []
  const done = new Set<JiraBundle>()
  for (const release of releases) {
    const bundle = bundleOf(bundles, release.name)
    if (!bundle) entries.push({ ...release, id: release.name, parts: [release.name] })
    else if (!done.has(bundle)) {
      done.add(bundle)
      const parts = releases.filter(({ name }) => bundle.releases.includes(name))
      const ahead = parts.filter(({ released }) => !released)
      const dates = (ahead.length ? ahead : parts).flatMap(({ date }) => date ?? []).sort()
      entries.push({
        id: bundle.releases[0]!,
        name: bundle.name,
        parts: bundle.releases,
        projects: [...new Set(parts.flatMap(({ projects }) => projects))],
        date: (ahead.length ? dates[0] : dates.at(-1)) ?? null,
        released: !ahead.length,
        mine: parts.some(({ mine }) => mine),
      })
    }
  }
  return entries
}

const plain = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const version = (name: string) => /\d+(?:\.\d+)+/.exec(name)?.[0]
export const daysApart = (a: string | null, b: string | null) =>
  a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000 : NaN

export type JiraMatch = 'name' | 'version' | 'day'
const matches: Record<JiraMatch, (a: JiraReleaseEntry, b: JiraReleaseEntry) => boolean> = {
  name: (a, b) => a.parts.some((x) => b.parts.some((y) => plain(x) === plain(y))),
  // The same number half a year apart is a coincidence.
  version: (a, b) =>
    !(daysApart(a.date, b.date) > 45) &&
    a.parts.some((x) => !!version(x) && b.parts.some((y) => version(x) === version(y))),
  day: (a, b) => daysApart(a.date, b.date) === 0,
}

export type JiraSuggestion = { reason: JiraMatch; entries: JiraReleaseEntry[] }
/**
 * Upcoming releases that look like one. A project doesn't plan one release twice, so those that
 * share a project never match.
 */
export function suggestBundles(
  entries: JiraReleaseEntry[],
  bundles: JiraBundles,
): JiraSuggestion[] {
  const open = entries
    .filter(({ released }) => !released)
    .sort((a, b) => Number(b.mine) - Number(a.mine))
  const used = new Set<JiraReleaseEntry>()
  const found: JiraSuggestion[] = []
  for (const reason of ['name', 'version', 'day'] as const)
    for (const first of open) {
      if (used.has(first)) continue
      const group = [first]
      for (const other of open) {
        const fits =
          !used.has(other) &&
          group.every(
            (entry) =>
              entry !== other &&
              matches[reason](entry, other) &&
              !entry.projects.some((project) => other.projects.includes(project)) &&
              !isApart(bundles, entry.parts, other.parts),
          )
        if (fits && [...group, other].flatMap(({ parts }) => parts).length <= bundleLimit)
          group.push(other)
      }
      if (group.length < 2) continue
      group.forEach((entry) => used.add(entry))
      found.push({ reason, entries: group })
    }
  return found
}

/** A name for a bundle from what its releases have in common, if anything. */
export function commonName(names: string[]) {
  const [first = '', ...rest] = names
  const words = (name: string) =>
    name.split(/\s+/).map((word) => plain(word).replace(/^v(?=\d)/, ''))
  const shared = first
    .split(/\s+/)
    .filter((_, index) => {
      const word = words(first)[index]!
      return !!word && rest.every((name) => words(name).includes(word))
    })
    .join(' ')
  if (!shared) return ''
  if (!rest.length) return first
  return /^v?[\d.]+$/i.test(shared) ? `Release ${shared.replace(/^v/i, '')}` : shared
}

/** "App 2.1 and Web 2.1", or with many "App 2.1, Web 2.1 and 3 more". */
export function listNames(names: string[]) {
  if (names.length < 3) return names.join(' and ')
  return names.length === 3
    ? `${names[0]}, ${names[1]} and ${names[2]}`
    : `${names[0]}, ${names[1]} and ${names.length - 2} more`
}
