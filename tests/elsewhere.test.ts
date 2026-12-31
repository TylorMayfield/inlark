import { describe, expect, it } from 'vitest'
import { blankContact, type Contact } from '../apps/desktop/src/renderer/src/contacts'
import {
  contactsWith,
  hasWords,
  testsWith,
  wordsElsewhere,
} from '../apps/desktop/src/renderer/src/elsewhere/find'
import type { ZephyrCase, ZephyrCycle } from '../apps/desktop/src/renderer/src/zephyr/contracts'

const person = (displayName: string, more: Partial<Contact> = {}): Contact => ({
  ...blankContact(),
  id: displayName,
  displayName,
  ...more,
})
const testCase = (key: string, name: string, labels: string[] = []) =>
  ({ key, name, labels, state: 'Approved' }) as ZephyrCase
const cycle = (key: string, name: string) => ({ key, name }) as ZephyrCycle

describe('searching the other tabs from mail', () => {
  it('uses the plain words of a search', () => {
    expect(wordsElsewhere('  kitchen   plans ')).toBe('kitchen plans')
    expect(wordsElsewhere('"kitchen plans" OR (cabin)')).toBe('kitchen plans cabin')
    expect(wordsElsewhere('SHOP-12')).toBe('SHOP-12')
    expect(wordsElsewhere('lunch - friday')).toBe('lunch friday')
    expect(wordsElsewhere('Re: kitchen')).toBe('Re: kitchen')
  })

  it('leaves searches only mail can answer to mail', () => {
    for (const text of ['from:maya', 'plans has:attachment', '-from:maya', '(subject:plans)'])
      expect(wordsElsewhere(text)).toBe('')
    expect(wordsElsewhere('plans -kitchen')).toBe('')
    expect(wordsElsewhere('plans -"old kitchen"')).toBe('')
  })

  it('matches the beginnings of words, whatever their accents', () => {
    expect(hasWords('Kitchen plans', 'pla kit')).toBe(true)
    expect(hasWords('Kitchen plans', 'in')).toBe(false)
    expect(hasWords('Café Müller', 'cafe mul')).toBe(true)
    expect(hasWords('(555) 0100', '555')).toBe(true)
  })

  it('puts people with that name before others at a company of that name', () => {
    const contacts = [
      person('Ana Ruiz', { organization: 'Rossi Tires' }),
      person('Marco Rossi'),
      person('Sam Ortiz', { emails: [{ label: '', value: 'sam@homes.example' }] }),
    ]
    expect(contactsWith(contacts, 'rossi').map(({ id }) => id)).toEqual(['Marco Rossi', 'Ana Ruiz'])
    expect(contactsWith(contacts, 'homes').map(({ id }) => id)).toEqual(['Sam Ortiz'])
  })

  it('finds tests by name or label, and by key only when a whole key is typed', () => {
    const cases = [testCase('SHOP-T1', 'Pay with a card'), testCase('SHOP-T12', 'Menu', ['smoke'])]
    const cycles = [cycle('SHOP-R1', 'Card release')]
    const keys = (query: string) => testsWith(cases, cycles, query).map(({ item }) => item)
    expect(keys('card')).toEqual([
      { kind: 'test', key: 'SHOP-T1' },
      { kind: 'cycle', key: 'SHOP-R1' },
    ])
    expect(keys('smoke')).toEqual([{ kind: 'test', key: 'SHOP-T12' }])
    expect(keys('shop')).toEqual([])
    expect(keys('shop-t1')).toEqual([{ kind: 'test', key: 'SHOP-T1' }])
  })
})
