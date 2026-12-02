export type LabeledValue = { label: string; value: string }
export type ContactAddress = {
  label: string
  street: string
  city: string
  region: string
  postalCode: string
  country: string
}
export type Contact = {
  id: string
  displayName: string
  givenName: string
  additionalName: string
  familyName: string
  prefix: string
  suffix: string
  nickname: string
  organization: string
  jobTitle: string
  birthday: string
  notes: string
  emails: LabeledValue[]
  phones: LabeledValue[]
  websites: LabeledValue[]
  addresses: ContactAddress[]
  tags: string[]
}
export type ContactBook = { revision: number; contacts: Contact[] }
export const importLimit = 32 * 1024 * 1024
export const fieldLimit = 8
export const blankAddress = (): ContactAddress => ({
  label: '',
  street: '',
  city: '',
  region: '',
  postalCode: '',
  country: '',
})
export function blankContact(): Contact {
  return {
    id: crypto.randomUUID(),
    displayName: '',
    givenName: '',
    additionalName: '',
    familyName: '',
    prefix: '',
    suffix: '',
    nickname: '',
    organization: '',
    jobTitle: '',
    birthday: '',
    notes: '',
    emails: [],
    phones: [],
    websites: [],
    addresses: [],
    tags: [],
  }
}
export const nameFields = [
  'displayName',
  'givenName',
  'additionalName',
  'familyName',
  'prefix',
  'suffix',
  'nickname',
  'organization',
  'jobTitle',
] as const
export const valueFields = ['emails', 'phones', 'websites'] as const
export const addressFields = ['street', 'city', 'region', 'postalCode', 'country'] as const

function clean(value: string, max: number, multiline = false) {
  const line = value.replace(/\r\n?/g, '\n')
  const val = (
    multiline
      ? line.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/gu, ' ')
      : line.replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ')
  ).trim()
  if (new TextEncoder().encode(val).length > max) throw new Error('A contact field is too long.')
  return val
}

function birthday(value: string) {
  const v = value.trim()
  const short = /^--(\d{2})-?(\d{2})$/.exec(v)
  const full = /^(\d{4})[-/]?(\d{2})[-/]?(\d{2})$/.exec(v)
  const parts = full ? [full[1], full[2], full[3]] : short ? ['2000', short[1], short[2]] : null
  if (!v) return ''
  if (!parts || parts[0] === '0000') return null
  const [y, m, d] = parts.map(Number)
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (m < 1 || m > 12 || d < 1 || d > days[m - 1]) return null
  return full ? parts.join('-') : '--' + parts.slice(1).join('-')
}

export function contactName(c: Contact): string {
  return (
    c.displayName ||
    [c.prefix, c.givenName, c.additionalName, c.familyName, c.suffix].filter(Boolean).join(' ') ||
    c.nickname ||
    c.organization ||
    c.emails[0]?.value ||
    c.phones[0]?.value ||
    'Unnamed contact'
  )
}

export function normalizeContact(source: Contact, fromImport = false): Contact {
  const next = { ...source }
  for (const key of nameFields) next[key] = clean(source[key], 512)
  next.notes = clean(source.notes, 16_384, true)
  const date = birthday(source.birthday)
  if (date === null && !fromImport)
    throw new Error('Use YYYY-MM-DD, or --MM-DD if you don’t know the year.')
  if (date === null && source.birthday && fromImport) {
    next.notes = clean(
      [next.notes, 'Imported birthday: ' + clean(source.birthday, 512)].filter(Boolean).join('\n'),
      16_384,
      true,
    )
  }
  next.birthday = date ?? ''
  for (const key of valueFields) {
    next[key] = source[key]
      .map((v) => ({ label: clean(v.label, 128), value: clean(v.value, 1024) }))
      .filter((v) => v.value)
    if (next[key].length > fieldLimit)
      throw new Error('A contact has more than eight values in one field.')
  }
  next.addresses = source.addresses
    .map((v) => ({
      label: clean(v.label, 128),
      street: clean(v.street, 2048, true),
      city: clean(v.city, 512),
      region: clean(v.region, 512),
      postalCode: clean(v.postalCode, 512),
      country: clean(v.country, 512),
    }))
    .filter((v) => addressFields.some((k) => v[k]))
  if (next.addresses.length > fieldLimit)
    throw new Error('A contact has more than eight addresses.')
  next.tags = Array.from(new Set(source.tags.map((t) => clean(t, 128)).filter(Boolean)))
  if (next.tags.length > 32) throw new Error('A contact has more than 32 tags.')
  if (
    !next.displayName &&
    !next.givenName &&
    !next.familyName &&
    !next.nickname &&
    !next.organization &&
    !next.emails.length &&
    !next.phones.length
  ) {
    throw new Error('Add a name, company, email, or phone number.')
  }
  return next
}

export function contactSearch(contact: Contact, text: string) {
  const cmp = (value: string) =>
    value
      .normalize('NFKD')
      .replace(/\p{Mark}/gu, '')
      .toLowerCase()
  const indexed = cmp(
    [
      contactName(contact),
      ...nameFields.map((k) => contact[k]),
      ...contact.tags,
      ...valueFields.flatMap((k) => contact[k].map((v) => v.value)),
      ...contact.addresses.flatMap((a) => addressFields.map((k) => a[k])),
    ].join(' '),
  )
  return cmp(text)
    .trim()
    .split(/\s+/u)
    .every((v) => indexed.includes(v))
}

export function addressLine(address: ContactAddress): string {
  const city = [[address.city, address.region].filter(Boolean).join(', '), address.postalCode]
    .filter(Boolean)
    .join(' ')
  return [address.street, city, address.country].filter(Boolean).join('\n')
}

export function previewImport(current: Contact[], imported: Contact[]) {
  const accepted: Contact[] = []
  let duplicates = 0
  const emails = new Set<string>()
  const fingerprints = new Set<string>()
  const identity = (c: Contact) => {
    const { id: _, ...fields } = c
    return JSON.stringify(fields)
  }
  const remember = (c: Contact) => {
    for (const email of c.emails) emails.add(email.value.trim().toLowerCase())
    fingerprints.add(identity(c))
  }
  current.forEach(remember)
  for (const c of imported) {
    if (
      c.emails.some((e) => emails.has(e.value.trim().toLowerCase())) ||
      fingerprints.has(identity(c))
    )
      duplicates++
    else {
      accepted.push(c)
      remember(c)
    }
  }
  return { accepted, duplicates }
}
