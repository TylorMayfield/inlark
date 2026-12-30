import { describe, expect, it } from 'vitest'
import type { JiraPerson, JiraTicket } from '../apps/desktop/src/renderer/src/jira/contracts'
import {
  commentParts,
  mentioned,
  suggestPeople,
  ticketSearch,
  typing,
  type Known,
} from '../apps/desktop/src/renderer/src/jira/tags'

const person = (id: string, name: string, me = false): JiraPerson => ({ id, name, me })
const sam = person('me', 'Sam Rivera', true)
const priya = person('p', 'Priya Nair')
const [tom, tomas] = [person('t1', 'Tom Okafor'), person('t2', 'Tom Berg')]
const jose = person('j', 'José Díaz')
const everyone = [sam, priya, tom, tomas, jose]
const known = (over: Partial<Known> = {}): Known => ({
  picked: [],
  people: () => everyone,
  ticket: (key) => key.startsWith('SHOP-'),
  ...over,
})
const tags = (text: string, over?: Partial<Known>) =>
  commentParts(text, known(over)).flatMap((part) =>
    part.person ? [`${part.text}=${part.person.id}`] : part.ticket ? [part.ticket] : [],
  )

describe('tags in Jira comments', () => {
  it('knows people by first, last and full name', () => {
    expect(tags('@Sam, can you ask @nair? (@priya nair) @jose.')).toEqual([
      '@Sam=me',
      '@nair=p',
      '@priya nair=p',
      '@jose=j',
    ])
  })

  it('tags no one when a name is shared, unknown or part of an address', () => {
    expect(tags('@Tom @media sam@example.test @ @Sammy')).toEqual([])
    expect(tags('@Tom Okafor and @Tom', { picked: [tomas] })).toEqual(['@Tom Okafor=t1'])
    expect(tags('@Tom Berg', { picked: [tomas], people: () => undefined })).toEqual([
      '@Tom Berg=t2',
    ])
    expect(tags('@Sam', { people: () => [sam, person('x', 'Sam Lee')] })).toEqual(['@Sam=me'])
  })

  it('finds tickets by key, but not in links or longer words', () => {
    expect(tags('SHOP-12, (SHOP-3) UTF-8 xSHOP-1 SHOP-1-a SHOP-2x')).toEqual(['SHOP-12', 'SHOP-3'])
    expect(tags('https://example-team.atlassian.net/browse/SHOP-9 https://a.test/@sam')).toEqual([])
  })

  it('keeps every character of the comment', () => {
    const text = ' Hi @Sam\n\nsee SHOP-1 & @Tom, https://a.test/SHOP-2 '
    const parts = commentParts(text, known())
    expect(parts.map((part) => part.text).join('')).toBe(text)
    expect(mentioned(text)).toEqual({ people: ['sam', 'tom'], tickets: ['SHOP-1'] })
  })

  it('suggests while something is typed after a sign', () => {
    const at = (text: string, over?: Partial<Known>) =>
      typing(text, text.length, commentParts(text, known(over)))
    expect(at('Hi @')).toEqual({ at: 3, kind: 'person', text: '' })
    expect(at('Hi @Tom Ok')).toEqual({ at: 3, kind: 'person', text: 'Tom Ok' })
    expect(at('#gift card')).toEqual({ at: 0, kind: 'ticket', text: 'gift card' })
    for (const text of ['sam@ex', '@ hello', '@Sam can', '@Priya Nair ', '#1 reason', '@Tom\nhi'])
      expect(at(text), text).toBeNull()
    expect(at('@Sam')).toMatchObject({ text: 'Sam' })
  })

  it('puts people on the ticket first and trusts Jira for email matches', () => {
    const names = (typed: string, fresh: boolean) =>
      suggestPeople(typed, [priya, sam], [jose, sam, tom], fresh).map((item) => item.id)
    expect(suggestPeople('', [priya, sam], [], true)).toEqual([priya, sam])
    expect(names('sa', true)).toEqual(['me', 'j', 't1'])
    expect(names('jose d', true)).toEqual(['j'])
    expect(names('to', false)).toEqual(['t1'])
  })

  it('reads a number as a ticket of the same project', () => {
    const ticket = { key: 'SHOP-212' } as JiraTicket
    expect(ticketSearch('19', ticket)).toBe('SHOP-19')
    expect(ticketSearch(' gift card ', ticket)).toBe('gift card')
  })
})
