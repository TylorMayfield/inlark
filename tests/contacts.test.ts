import { describe, expect, it } from 'vitest'
import {
  contactsCSV,
  contactsVCard,
  importContacts,
} from '../apps/desktop/src/renderer/src/contact-files'
import {
  blankAddress,
  blankContact,
  contactName,
  contactSearch,
  normalizeContact,
  previewImport,
} from '../apps/desktop/src/renderer/src/contacts'

const contact = () =>
  normalizeContact({
    ...blankContact(),
    givenName: 'Anaïs',
    additionalName: 'Lou',
    familyName: 'Nguyễn',
    organization: 'A;B',
    jobTitle: 'Team \u201cLead\u201d',
    notes: 'Line one, "quoted"\nLine two \\ path\n' + '雪'.repeat(90),
    birthday: '--02-29',
    emails: [
      { label: 'Work', value: 'testing@example.test' },
      { label: 'Dog rescue', value: 'rescue@example.test' },
    ],
    phones: [{ label: 'Mobile', value: '+1 (555) 123-4567' }],
    websites: [{ label: 'Portfolio', value: 'https://example.test/path?a=1;b=2' }],
    addresses: [
      {
        ...blankAddress(),
        label: 'Office',
        street: '10 Pine St\nUnit 3',
        city: 'Boston',
        region: 'MA',
        postalCode: '02101',
        country: 'USA',
      },
    ],
    tags: ['Friends', 'Rescue; local', 'Co-op, volunteers'],
  })
const noId = <T extends { id: string }>({ id: _, ...props }: T) => props

describe('contact file exchange', () => {
  it('round-trips names, Unicode and folded vCard lines, labels and structured addresses', () => {
    const original = contact()
    const vcf = contactsVCard([original])
    expect(vcf).toContain('FN:Anaïs Lou Nguyễn')
    expect(vcf.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75)).toBe(
      true,
    )
    const imported = importContacts(vcf, 'example.vcf')
    expect(imported.skipped).toBe(0)
    expect(imported.unsupported).toBe(0)
    expect(noId(imported.contacts[0])).toEqual(noId(original))
  })

  it('reads Apple custom labels, URI phones and legacy quoted-printable UTF-8', () => {
    const result = importContacts(
      [
        'BEGIN:VCARD',
        'VERSION:2.1',
        'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Ana=',
        '=C3=AFs',
        'item1.TEL;TYPE=CELL:tel:+15551234;ext=22',
        'item1.X-ABLabel:_$!<iPhone>!$_',
        'PHOTO;ENCODING=BASE64:abc',
        'END:VCARD',
      ].join('\r\n'),
      'old.vcf',
    )
    expect(result.unsupported).toBe(1)
    expect(result.contacts[0]).toMatchObject({
      displayName: 'Anaïs',
      phones: [{ label: 'iPhone', value: '+15551234 ext. 22' }],
    })
  })

  it('handles CSV quotes, line breaks, labels and spreadsheet formulas safely', () => {
    const original = { ...contact(), displayName: '=SUM(2,3)', nickname: "'Jo" }
    const csv = contactsCSV([original])
    expect(csv).toContain('"\'=SUM(2,3)"')
    expect(csv).toContain('"\'+1 (555) 123-4567"')
    const parsed = importContacts(csv, 'test.csv')
    expect(noId(parsed.contacts[0])).toEqual(noId(original))
  })

  it('imports Google-style and common CSV headers and rejects malformed files', () => {
    const parsed = importContacts(
      '\uFEFFFirst Name,Last Name,E-mail 1 - Type,E-mail 1 - Value,Phone 1 - Value,Address 1 - Postal Code,Labels\nA,Person,Work,sample@example.test,+15005550000,01234,Home ::: Friends',
      'google.csv',
    )
    expect(parsed.contacts[0]).toMatchObject({
      givenName: 'A',
      familyName: 'Person',
      emails: [{ label: 'Work', value: 'sample@example.test' }],
      addresses: [{ postalCode: '01234' }],
      tags: ['Home', 'Friends'],
    })
    expect(() => importContacts('Name,Email\n"Broken', 'bad.csv')).toThrow(/quoted/)
    expect(() => importContacts('BEGIN:VCARD\nFN:Broken', 'bad.vcf')).toThrow(/incomplete/)
    expect(() => importContacts('Reference,Price\nfoo,123', 'inventory.csv')).toThrow(
      /contact columns/,
    )
  })

  it('skips duplicate emails or exact cards but preserves distinct same-name contacts', () => {
    const original = contact()
    const different = {
      ...original,
      id: 'different',
      emails: [{ label: '', value: 'another@example.test' }],
    }
    const phoneOnly = normalizeContact({
      ...blankContact(),
      phones: [{ label: 'Home', value: '+15552233' }],
    })
    const roundTrip = importContacts(contactsVCard([phoneOnly]), 'test.vcf').contacts[0]
    const merged = previewImport(
      [original, phoneOnly],
      [
        { ...original, id: 'dupe', emails: [{ label: 'Inbox', value: 'TESTING@EXAMPLE.TEST' }] },
        roundTrip,
        different,
      ],
    )
    expect(merged).toEqual({ accepted: [different], duplicates: 2 })
    expect(contactName(original)).toBe('Anaïs Lou Nguyễn')
    expect(contactSearch(original, 'anais boston')).toBe(true)
    expect(contactSearch(original, 'tampa')).toBe(false)
  })
})
