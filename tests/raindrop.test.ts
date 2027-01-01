import { afterEach, describe, expect, it } from 'vitest'
import { bookmarksWith } from '../apps/desktop/src/renderer/src/elsewhere/find'
import { linkActions, offerForLinks } from '../apps/desktop/src/renderer/src/link-actions'
import type {
  Bookmark,
  RaindropCollection,
  RaindropShelf,
} from '../apps/desktop/src/renderer/src/raindrop/contracts'
import {
  nested,
  pastedLink,
  placeCount,
  queryFor,
  raindropError,
  readPlace,
  savesTo,
  withTags,
  withoutRepeats,
} from '../apps/desktop/src/renderer/src/raindrop/model'

const collection = (
  id: number,
  title: string,
  parent: number | null = null,
  count = 1,
): RaindropCollection => ({ id, title, parent, count })
const bookmark = (id: number, title: string, more: Partial<Bookmark> = {}): Bookmark => ({
  id,
  title,
  link: `https://example.test/${id}`,
  excerpt: '',
  note: '',
  domain: 'example.test',
  cover: null,
  tags: [],
  favorite: false,
  collection: -1,
  created: null,
  ...more,
})

describe('the field that searches and saves', () => {
  it('takes addresses as links to save', () => {
    expect(pastedLink(' https://example.test/a?b=1 ')).toBe('https://example.test/a?b=1')
    expect(pastedLink('www.example.test')).toBe('https://www.example.test')
    expect(pastedLink('example.test/guide')).toBe('https://example.test/guide')
  })

  it('takes everything else as words to search for', () => {
    for (const text of [
      '',
      'grid',
      'node.js',
      'see https://example.test',
      'mailto:a@b.test',
      '#css',
    ])
      expect(pastedLink(text)).toBeUndefined()
  })
})

describe('places', () => {
  it('asks Raindrop for what is on screen, and saves there', () => {
    expect(queryFor({ kind: 'favorites' }, 'grid')).toEqual({
      collection: 0,
      favorites: true,
      text: 'grid',
    })
    expect(queryFor({ kind: 'tag', name: 'css' }, '')).toEqual({ collection: 0, tag: 'css' })
    expect(savesTo({ kind: 'collection', id: 7 })).toEqual({ collection: 7 })
    expect(savesTo({ kind: 'tag', name: 'css' })).toEqual({ tags: ['css'] })
    expect(savesTo({ kind: 'favorites' })).toEqual({})
  })

  it('remembers the last one, and starts with everything when that can’t be read', () => {
    expect(readPlace('{"kind":"collection","id":7}')).toEqual({ kind: 'collection', id: 7 })
    for (const saved of [null, '', 'null', '{"kind":"collection"}', '{"kind":"elsewhere"}'])
      expect(readPlace(saved)).toEqual({ kind: 'all' })
  })

  it('puts collections under their parents and never loses one', () => {
    const all = [
      collection(2, 'Type', 1, 4),
      collection(3, 'Cooking'),
      collection(1, 'Design', null, 3),
      collection(4, 'Lost', 99),
      collection(5, 'Loop A', 6),
      collection(6, 'Loop B', 5),
    ]
    expect(nested(all).map(({ path, depth }) => [path, depth])).toEqual([
      ['Cooking', 0],
      ['Design', 0],
      ['Design / Type', 1],
      ['Lost', 0],
      ['Loop A', 0],
      ['Loop A / Loop B', 1],
    ])
    const shelf = { collections: all, tags: [{ name: 'css', count: 2 }], all: 9 } as RaindropShelf
    expect(placeCount({ kind: 'collection', id: 1 }, shelf)).toBe(7)
    expect(placeCount({ kind: 'tag', name: 'css' }, shelf)).toBe(2)
    expect(placeCount({ kind: 'all' }, shelf)).toBe(9)
  })
})

describe('bookmarks', () => {
  it('adds typed tags once, with or without #', () => {
    expect(withTags(['css'], '#grid, CSS, front end,')).toEqual(['css', 'grid', 'front end'])
  })

  it('shows each bookmark once when the list moved between two pages', () => {
    const [a, b] = [bookmark(1, 'A'), bookmark(2, 'B')]
    expect(withoutRepeats([a, b, a])).toEqual([a, b])
  })

  it('leaves what is only close in meaning out of a mail search', () => {
    const all = [
      bookmark(1, 'How I start my day'),
      bookmark(2, 'Morning routine'),
      bookmark(3, 'Coffee', { tags: ['morning', 'routine'] }),
    ]
    expect(bookmarksWith(all, 'morning rou').map(({ id }) => id)).toEqual([2, 3])
  })

  it('keeps Raindrop’s own reason for a failure', () => {
    expect(raindropError({ kind: 'network', message: 'Offline' }).message).toBe('Offline')
    expect(raindropError(new TypeError('x is undefined'))).toMatchObject({ kind: 'other' })
  })
})

describe('links in emails and notes', () => {
  let stop = () => {}
  afterEach(() => stop())

  it('offers to save them only while Raindrop is connected', () => {
    expect(linkActions('https://example.test')).toEqual([])
    const saved: string[] = []
    stop = offerForLinks((url) => ({
      label: 'Save to Raindrop',
      onSelect: () => void saved.push(url),
    }))
    const [action] = linkActions('https://example.test')
    if (action && 'onSelect' in action) void action.onSelect()
    expect(saved).toEqual(['https://example.test'])
    stop()
    expect(linkActions('https://example.test')).toEqual([])
  })
})
