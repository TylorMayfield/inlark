import { describe, expect, it } from 'vitest'
import { blankContact } from '../apps/desktop/src/renderer/src/contacts'
import {
  itemHref,
  keyKind,
  linkedItem,
  type NoteItem,
} from '../apps/desktop/src/renderer/src/notes/links'
import {
  noteSchema,
  readMarkdown,
  writeMarkdown,
} from '../apps/desktop/src/renderer/src/notes/markdown'
import { linkedContact } from '../apps/desktop/src/renderer/src/notes/outside'

const items: NoteItem[] = [
  { kind: 'contact', id: 'c (1)/x', email: "o'brien+a@example.test" },
  { kind: 'contact', id: 'c-2' },
  { kind: 'ticket', key: 'SHOP-12', url: 'https://example-team.atlassian.net/browse/SHOP-12' },
  { kind: 'test', key: 'SHOP-T4' },
  { kind: 'cycle', key: 'SHOP-R5' },
  { kind: 'email', provider: 'gmail', account: 'gmail-ab12', id: '1790000000000000001' },
  { kind: 'email', provider: 'jmap', account: 'u1', id: 'M/(9)~x' },
]
const again = (body: string) => writeMarkdown(noteSchema.nodeFromJSON(readMarkdown(body)))

describe('links to the rest of inlark', () => {
  it('reads back every address it writes', () => {
    for (const item of items) expect(linkedItem(itemHref(item))).toEqual(item)
  })

  it('keeps links and awkward names as they are in a page', () => {
    for (const item of items) {
      const label = 'Fix [beta] *now* (card) \\ `x`'
      const doc = noteSchema.nodeFromJSON({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'See ' },
              { type: 'itemLink', attrs: { href: itemHref(item), label } },
              { type: 'text', text: ' today' },
            ],
          },
        ],
      })
      const text = writeMarkdown(doc)
      expect(readMarkdown(text)).toEqual(doc.toJSON())
      expect(again(text)).toBe(text)
    }
  })

  it('leaves other addresses alone', () => {
    for (const other of [
      'https://example.com/browse/SHOP-12',
      'https://example-team.atlassian.net.example.com/browse/SHOP-12',
      'http://example-team.atlassian.net/browse/SHOP-12',
      'https://example-team.atlassian.net/browse/SHOP',
      'inlark:email/gmail/a',
      'inlark:zephyr/SHOP-9',
      'inlark:contact/%E0',
      'inlark:other/x',
      'page.md',
    ])
      expect(linkedItem(other)).toBeUndefined()
    const link = '[Site](https://example.com/browse/SHOP-12)\n'
    expect(again(link)).toBe(link)
  })

  it('tells typed keys apart', () => {
    expect(keyKind('shop-12')).toBe('ticket')
    expect(keyKind('SHOP-T12')).toBe('test')
    expect(keyKind('shop-r3 ')).toBe('test')
    expect(keyKind('dinner')).toBeUndefined()
  })

  it('finds a contact that has another id on this computer', () => {
    const maya = {
      ...blankContact(),
      displayName: 'Maya',
      emails: [{ label: '', value: 'Maya@example.test' }],
    }
    const marco = { ...blankContact(), displayName: 'Marco' }
    const all = [marco, maya]
    expect(linkedContact(all, { id: maya.id }, '')).toBe(maya)
    expect(linkedContact(all, { id: 'other', email: 'maya@example.test' }, 'Old name')).toBe(maya)
    expect(linkedContact(all, { id: 'other' }, 'Marco')).toBe(marco)
    // Someone with the same name but another address may be someone else.
    expect(
      linkedContact(all, { id: 'other', email: 'marco@example.test' }, 'Marco'),
    ).toBeUndefined()
  })
})
