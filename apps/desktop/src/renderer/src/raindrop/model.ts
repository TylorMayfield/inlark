import { linkTarget } from '../link-target'
import type {
  Bookmark,
  BookmarkQuery,
  RaindropCollection,
  RaindropError,
  RaindropShelf,
} from './contracts'

export const unsorted = -1
export const trash = -99

/** What the list shows: everything, one of Raindrop's own places, a collection or a tag. */
export type RaindropPlace =
  | { kind: 'all' | 'unsorted' | 'favorites' | 'trash' }
  | { kind: 'collection'; id: number }
  | { kind: 'tag'; name: string }

export const samePlace = (a: RaindropPlace, b: RaindropPlace) =>
  JSON.stringify(a) === JSON.stringify(b)

export function readPlace(saved: string | null): RaindropPlace {
  try {
    const place = JSON.parse(saved ?? '') as Record<string, unknown> | null
    if (place?.kind === 'collection' && typeof place.id === 'number')
      return { kind: 'collection', id: place.id }
    if (place?.kind === 'tag' && typeof place.name === 'string')
      return { kind: 'tag', name: place.name }
    if (place?.kind === 'unsorted' || place?.kind === 'favorites' || place?.kind === 'trash')
      return { kind: place.kind }
  } catch {
    // Starts with everything.
  }
  return { kind: 'all' }
}

export function queryFor(place: RaindropPlace, text: string): BookmarkQuery {
  const words = text ? { text } : {}
  switch (place.kind) {
    case 'collection':
      return { collection: place.id, ...words }
    case 'unsorted':
      return { collection: unsorted, ...words }
    case 'trash':
      return { collection: trash, ...words }
    case 'favorites':
      return { collection: 0, favorites: true, ...words }
    case 'tag':
      return { collection: 0, tag: place.name, ...words }
    case 'all':
      return { collection: 0, ...words }
  }
}

/** Where a link goes when it is saved while this is on screen. */
export function savesTo(place: RaindropPlace): { collection?: number; tags?: string[] } {
  if (place.kind === 'collection') return { collection: place.id }
  return place.kind === 'tag' ? { tags: [place.name] } : {}
}

export function raindropError(cause: unknown): RaindropError {
  if (cause && typeof cause === 'object' && 'kind' in cause && 'message' in cause)
    return cause as RaindropError
  return {
    kind: 'other',
    message: typeof cause === 'string' ? cause : 'Something went wrong with Raindrop. Try again.',
  }
}

/**
 * The address in the search field, when it is one to save. “node.js” is something to search for,
 * so an address without https:// needs www. or a path.
 */
export function pastedLink(text: string): string | undefined {
  const typed = text.trim()
  if (!/^(https?:\/\/|www\.|[^\s/]+\.[a-z]{2,}\/)/i.test(typed)) return undefined
  const link = linkTarget(typed)
  return link && /^https?:/i.test(link) ? link : undefined
}

export type NestedCollection = RaindropCollection & { depth: number; path: string }

/** Collections under the one they are in, by name. One whose parent is missing stays visible. */
export function nested(collections: readonly RaindropCollection[]): NestedCollection[] {
  const ids = new Set(collections.map(({ id }) => id))
  const sorted = [...collections].sort((a, b) => a.title.localeCompare(b.title))
  const seen = new Set<number>()
  const result: NestedCollection[] = []
  const add = (collection: RaindropCollection, depth: number, above: string) => {
    if (seen.has(collection.id)) return
    seen.add(collection.id)
    const path = above ? `${above} / ${collection.title}` : collection.title
    result.push({ ...collection, depth, path })
    for (const inner of sorted) if (inner.parent === collection.id) add(inner, depth + 1, path)
  }
  for (const collection of sorted)
    if (collection.parent === null || !ids.has(collection.parent)) add(collection, 0, '')
  // Two that contain each other have no top.
  for (const collection of sorted) add(collection, 0, '')
  return result
}

export function placeName(place: RaindropPlace, shelf: RaindropShelf | undefined) {
  switch (place.kind) {
    case 'all':
      return 'All bookmarks'
    case 'unsorted':
      return 'Unsorted'
    case 'favorites':
      return 'Favorites'
    case 'trash':
      return 'Trash'
    case 'tag':
      return `#${place.name}`
    case 'collection':
      return shelf?.collections.find(({ id }) => id === place.id)?.title ?? 'Collection'
  }
}

export function placeCount(place: RaindropPlace, shelf: RaindropShelf | undefined) {
  if (!shelf) return undefined
  if (place.kind === 'tag') return shelf.tags.find(({ name }) => name === place.name)?.count
  if (place.kind !== 'collection') return shelf[place.kind]
  // The list also shows what is inside the collections in this one.
  const all = nested(shelf.collections)
  const at = all.findIndex(({ id }) => id === place.id)
  if (at < 0) return undefined
  let count = all[at]!.count
  for (const inner of all.slice(at + 1)) {
    if (inner.depth <= all[at]!.depth) break
    count += inner.count
  }
  return count
}

/** Tags are written with or without the #, and separated by commas. */
export function withTags(tags: readonly string[], typed: string): string[] {
  const next = [...tags]
  for (const part of typed.split(',')) {
    const tag = part.trim().replace(/^#+/, '').trim()
    if (tag && !next.some((known) => known.toLowerCase() === tag.toLowerCase())) next.push(tag)
  }
  return next
}

export const withoutRepeats = (bookmarks: readonly Bookmark[]) => {
  const seen = new Set<number>()
  return bookmarks.filter(({ id }) => !seen.has(id) && seen.add(id))
}
