import { describe, expect, it } from 'vitest'
import {
  namedRecipients,
  rankCorrespondents,
  recipientSuggestions,
  recipientSummary,
} from '../apps/desktop/src/renderer/src/native-mail/compose/recipients'

describe('people offered while an address is typed', () => {
  it('puts contacts first, then people written to, then senders, each once', () => {
    expect(
      recipientSuggestions({
        contacts: [{ name: 'Priya Nair', email: 'Priya@example.com' }],
        correspondents: [{ email: 'jonas@example.com' }, { email: 'priya@example.com' }],
        senders: [
          { name: 'Jonas Weber', email: 'jonas@example.com' },
          { name: 'Lena', email: 'lena@example.com' },
        ],
      }),
    ).toEqual([
      { name: 'Priya Nair', email: 'priya@example.com' },
      { name: 'Jonas Weber', email: 'jonas@example.com' },
      { name: 'Lena', email: 'lena@example.com' },
    ])
  })

  it('leaves out the user and senders nobody can answer', () => {
    expect(
      recipientSuggestions({
        own: ['Me@example.com'],
        correspondents: [{ email: 'me@example.com' }],
        senders: [
          { email: 'no-reply@example.com' },
          { email: 'notifications@example.com' },
          { email: 'noreen@example.com' },
        ],
      }).map(({ email }) => email),
    ).toEqual(['noreen@example.com'])
  })

  it('ranks people by how often they were written to and keeps any name found', () => {
    expect(
      rankCorrespondents([
        { to: [{ email: 'a@example.com' }], cc: null },
        { to: [{ email: 'b@example.com' }] },
        { to: [{ name: 'Bo', email: 'B@example.com' }] },
      ]),
    ).toEqual([
      { name: 'Bo', email: 'b@example.com' },
      { name: undefined, email: 'a@example.com' },
    ])
  })
})

describe('who a reply goes to', () => {
  it('names saved addresses it knows and keeps the rest as typed', () => {
    expect(
      namedRecipients('priya@example.com, New@example.com,', [
        { name: 'Priya Nair', email: 'Priya@example.com' },
      ]),
    ).toEqual([
      { name: 'Priya Nair', email: 'priya@example.com' },
      { name: '', email: 'New@example.com' },
    ])
  })

  it('reads as a sentence at any length', () => {
    const people = ['Ana', 'Bo', 'Cy', 'Di'].map((name) => ({ name, email: name }))
    expect([0, 1, 2, 3, 4].map((count) => recipientSummary(people.slice(0, count)))).toEqual([
      '',
      'Ana',
      'Ana and Bo',
      'Ana, Bo and Cy',
      'Ana, Bo and 2 others',
    ])
  })
})
