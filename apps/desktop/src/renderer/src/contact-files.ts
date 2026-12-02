import {
  blankAddress,
  blankContact,
  normalizeContact,
  type Contact,
  type ContactAddress,
} from './contacts'

export type ImportContacts = { contacts: Contact[]; skipped: number; unsupported: number }

const textEncoder = new TextEncoder()
const unescapeV = (value: string) =>
  value.replace(/\\([nN;,\\])/g, (_, c) => (/n/i.test(c) ? '\n' : c))
const escapeV = (value: string) =>
  value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[;,]/g, '\\$&')
function splitEscaped(value: string, separator: string): string[] {
  const parts: string[] = []
  let current = ''
  for (let i = 0; i < value.length; i++) {
    const c = value[i]
    if (c === '\\' && i + 1 < value.length) current += c + value[++i]
    else if (c === separator) {
      parts.push(unescapeV(current))
      current = ''
    } else current += c
  }
  parts.push(unescapeV(current))
  return parts
}
function property(line: string) {
  let quoted = false
  let index = -1
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"' && line[i - 1] !== '\\') quoted = !quoted
    if (c === ':' && !quoted) {
      index = i
      break
    }
  }
  if (index < 1) return null
  const [key, ...params] = line.slice(0, index).split(';')
  const names = key.split('.')
  return {
    name: names.pop()?.toUpperCase() ?? '',
    group: names.join('.').toLowerCase(),
    params,
    raw: line.slice(index + 1),
  }
}
function typeLabel(params: string[], group: string, labels: Map<string, string>, fallback: string) {
  const custom = labels.get(group)
  if (custom) return custom.replace(/^_\$!<(.+)>!\$_$/, '$1')
  const tags = params.flatMap((p) =>
    /^TYPE=/i.test(p)
      ? p
          .replace(/^TYPE=/i, '')
          .replace(/"/g, '')
          .split(',')
      : [p],
  )
  const found = tags.find((t) => /^(home|work|cell|mobile|fax|other|main|pager)$/i.test(t))
  return found
    ? found.toLowerCase() === 'cell'
      ? 'Mobile'
      : found[0].toUpperCase() + found.slice(1).toLowerCase()
    : fallback
}

function vcardLines(text: string) {
  const out: string[] = []
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const last = out.at(-1) ?? ''
    if (
      last.endsWith('=') &&
      /^[^:]*;ENCODING=QUOTED-PRINTABLE[:;]/i.test(last) &&
      !/^(?:BEGIN|END):VCARD$/i.test(line.trim())
    ) {
      out[out.length - 1] = last.slice(0, -1) + line.replace(/^[ \t]/u, '')
    } else if (/^[ \t]/u.test(line) && out.length) {
      out[out.length - 1] += line.slice(1)
    } else out.push(line)
  }
  return out
}
function decodeVCardValue(p: NonNullable<ReturnType<typeof property>>) {
  if (p.params.some((v) => /^ENCODING=(B|BASE64)$/i.test(v))) return null
  if (!p.params.some((v) => /^ENCODING=QUOTED-PRINTABLE$/i.test(v))) return p.raw
  const charset =
    p.params
      .find((v) => /^CHARSET=/i.test(v))
      ?.split('=')[1]
      ?.replace(/"/g, '') ?? 'utf-8'
  if (!/^(utf-8|utf8|iso-8859-1|windows-1252|us-ascii)$/i.test(charset)) return null
  const bytes: number[] = []
  for (let i = 0; i < p.raw.length; i++) {
    const c = p.raw[i]
    if (c === '=' && /^[0-9a-f]{2}$/i.test(p.raw.slice(i + 1, i + 3))) {
      bytes.push(parseInt(p.raw.slice(i + 1, i + 3), 16))
      i += 2
    } else {
      const n = p.raw.charCodeAt(i)
      if (n > 127) return null
      bytes.push(n)
    }
  }
  try {
    return new TextDecoder(charset, { fatal: true }).decode(new Uint8Array(bytes))
  } catch {
    return null
  }
}
function parseVCard(text: string): ImportContacts {
  const lines = vcardLines(text)
  const out: ImportContacts = { contacts: [], skipped: 0, unsupported: 0 }
  let card: string[] | null = null
  let count = 0
  for (const line of lines) {
    if (/^BEGIN:VCARD$/i.test(line.trim())) {
      if (card) throw new Error('The vCard has an incomplete contact.')
      card = []
    } else if (/^END:VCARD$/i.test(line.trim())) {
      if (!card) throw new Error('The vCard has an unexpected end marker.')
      if (++count > 5000) throw new Error('Import up to 5,000 contacts at a time.')
      const properties = card.map(property).filter((p) => p !== null)
      const labels = new Map(
        properties.filter((p) => p.name === 'X-ABLABEL').map((p) => [p.group, unescapeV(p.raw)]),
      )
      const c = blankContact()
      const ownAutomaticName =
        properties.some((p) => p.name === 'X-INLARK-AUTO-FN' && p.raw === '1') &&
        properties.some((p) => p.name === 'PRODID' && p.raw === '-//inlark//Contacts//EN')
      for (const p of properties) {
        const raw = decodeVCardValue(p)
        if (raw === null) {
          out.unsupported++
          continue
        }
        const v = unescapeV(raw)
        switch (p.name) {
          case 'FN':
            if (!ownAutomaticName) c.displayName = v
            break
          case 'N': {
            const [last = '', first = '', middle = '', prefix = '', suffix = ''] = splitEscaped(
              p.raw,
              ';',
            )
            Object.assign(c, {
              familyName: last,
              givenName: first,
              additionalName: middle,
              prefix,
              suffix,
            })
            break
          }
          case 'NICKNAME':
            c.nickname = splitEscaped(raw, ',')[0]
            break
          case 'ORG':
            c.organization = splitEscaped(raw, ';').filter(Boolean).join(' · ')
            break
          case 'TITLE':
            c.jobTitle = v
            break
          case 'BDAY':
            c.birthday = v
            break
          case 'NOTE':
            c.notes = v
            break
          case 'CATEGORIES':
            c.tags.push(...splitEscaped(raw, ','))
            break
          case 'EMAIL':
          case 'TEL':
          case 'URL': {
            const key = p.name === 'EMAIL' ? 'emails' : p.name === 'TEL' ? 'phones' : 'websites'
            let value =
              p.name === 'EMAIL'
                ? v.replace(/^mailto:/i, '')
                : p.name === 'TEL'
                  ? v.replace(/^tel:/i, '')
                  : v
            if (p.name === 'TEL') value = value.replace(/;ext=(\d+)$/i, ' ext. $1')
            c[key].push({ label: typeLabel(p.params, p.group, labels, ''), value })
            break
          }
          case 'ADR': {
            const [
              box = '',
              extra = '',
              street = '',
              city = '',
              region = '',
              postalCode = '',
              country = '',
            ] = splitEscaped(raw, ';')
            c.addresses.push({
              label: typeLabel(p.params, p.group, labels, ''),
              street: [box, extra, street].filter(Boolean).join('\n'),
              city,
              region,
              postalCode,
              country,
            })
            break
          }
          case 'VERSION':
          case 'UID':
          case 'PRODID':
          case 'REV':
          case 'X-ABLABEL':
          case 'X-INLARK-AUTO-FN':
            break
          default:
            if (v) out.unsupported++
        }
      }
      try {
        out.contacts.push(normalizeContact(c, true))
      } catch {
        out.skipped++
      }
      card = null
    } else if (card) card.push(line)
  }
  if (card) throw new Error('The vCard has an incomplete contact. Nothing was imported.')
  if (!count) throw new Error('No vCards were found in that file.')
  return out
}

function fold(line: string) {
  const parts: string[] = []
  let current = ''
  let bytes = 0
  for (const ch of line) {
    const n = textEncoder.encode(ch).length
    if (bytes + n > 75) {
      parts.push(current)
      current = ' '
      bytes = 1
    }
    current += ch
    bytes += n
  }
  parts.push(current)
  return parts.join('\r\n')
}
export function contactsVCard(contacts: Contact[]) {
  return contacts
    .map((c) => {
      const name =
        c.displayName ||
        [c.prefix, c.givenName, c.additionalName, c.familyName, c.suffix]
          .filter(Boolean)
          .join(' ') ||
        c.nickname ||
        c.organization ||
        c.emails[0]?.value ||
        c.phones[0]?.value ||
        ''
      const lines = [
        'BEGIN:VCARD',
        'VERSION:3.0',
        'PRODID:-//inlark//Contacts//EN',
        'FN:' + escapeV(name),
        'N:' +
          [c.familyName, c.givenName, c.additionalName, c.prefix, c.suffix].map(escapeV).join(';'),
      ]
      if (!c.displayName) lines.push('X-INLARK-AUTO-FN:1')
      for (const [key, value] of Object.entries({
        NICKNAME: c.nickname,
        ORG: c.organization,
        TITLE: c.jobTitle,
        BDAY: c.birthday,
        NOTE: c.notes,
      })) {
        if (value) lines.push(key + ':' + escapeV(value))
      }
      if (c.tags.length) lines.push('CATEGORIES:' + c.tags.map(escapeV).join(','))
      let index = 0
      const add = (key: string, label: string, value: string) => {
        if (!label) {
          lines.push(key + ':' + value)
          return
        }
        const group = 'item' + ++index
        const std = /^(home|work|mobile|cell|fax|pager)$/i.test(label)
          ? ';TYPE=' + (label.toLowerCase() === 'mobile' ? 'CELL' : label.toUpperCase())
          : ''
        lines.push(group + '.' + key + std + ':' + value, group + '.X-ABLabel:' + escapeV(label))
      }
      for (const [key, fields] of [
        ['EMAIL', c.emails],
        ['TEL', c.phones],
        ['URL', c.websites],
      ] as const) {
        for (const field of fields) add(key, field.label, escapeV(field.value))
      }
      for (const a of c.addresses)
        add(
          'ADR',
          a.label,
          ['', '', a.street, a.city, a.region, a.postalCode, a.country].map(escapeV).join(';'),
        )
      lines.push('END:VCARD')
      return lines.map(fold).join('\r\n') + '\r\n'
    })
    .join('')
}

function parseCsvRows(text: string): string[][] {
  text = text.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let closed = false
  function pushField() {
    row.push(field)
    if (row.length > 300) throw new Error('The CSV has too many columns.')
    field = ''
    closed = false
  }
  function pushRow() {
    pushField()
    if (row.some(Boolean)) rows.push(row)
    row = []
    if (rows.length > 5001) throw new Error('Import up to 5,000 contacts at a time.')
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          quoted = false
          closed = true
        }
      } else field += c
    } else if (c === ',') pushField()
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      pushRow()
    } else if (c === '"' && !field && !closed) quoted = true
    else if (closed || c === '"')
      throw new Error('The CSV has an invalid quoted field. Nothing was imported.')
    else field += c
  }
  if (quoted) throw new Error('The CSV ends inside a quoted field. Nothing was imported.')
  if (row.length || field || closed) pushRow()
  return rows
}

const columns = [
  ['displayName', 'Name', 'Display Name', 'Full Name'],
  ['givenName', 'First Name', 'Given Name'],
  ['additionalName', 'Middle Name', 'Additional Name'],
  ['familyName', 'Last Name', 'Family Name', 'Surname'],
  ['prefix', 'Name Prefix', 'Prefix'],
  ['suffix', 'Name Suffix', 'Suffix'],
  ['nickname', 'Nickname'],
  ['organization', 'Organization Name', 'Organization 1 - Name', 'Company', 'Organization'],
  ['jobTitle', 'Organization Title', 'Organization 1 - Title', 'Job Title', 'Title'],
  ['birthday', 'Birthday', 'Birth Date'],
  ['notes', 'Notes', 'Note'],
] as const
const headerKey = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
const addrCols = [
  ['street', 'Street'],
  ['city', 'City'],
  ['region', 'Region'],
  ['postalCode', 'Postal Code'],
  ['country', 'Country'],
] as const
const risk = (value: string) => /^\s*[=+@\-]|^[\t\r\n]|^'/.test(value.normalize('NFKC'))
function parseCSV(text: string): ImportContacts {
  const [headers, ...rows] = parseCsvRows(text)
  if (!headers) throw new Error('The CSV has no header row.')
  const keys = new Map(headers.map((h, i) => [headerKey(h), i]))
  const recognized =
    columns.some(([, ...aliases]) => aliases.some((a) => keys.has(headerKey(a)))) ||
    headers.some((h) => /^(email|phone|address|website|url)/.test(headerKey(h)))
  if (!recognized)
    throw new Error('No contact columns found. Use an inlark or Google Contacts CSV.')
  const out: ImportContacts = { contacts: [], skipped: 0, unsupported: 0 }
  for (const row of rows) {
    const exported = row[keys.get('inlarkcsvversion') ?? -1] === '1'
    const get = (...names: string[]) => {
      for (const n of names) {
        const value = row[keys.get(headerKey(n)) ?? -1] ?? ''
        if (value !== '')
          return exported && value.startsWith("'") && risk(value.slice(1)) ? value.slice(1) : value
      }
      return ''
    }
    const c = blankContact()
    for (const [field, ...aliases] of columns) c[field] = get(...aliases)
    for (const [key, cap, first] of [
      ['emails', 'Email', ['Email', 'Email Address']],
      ['phones', 'Phone', ['Phone', 'Phone Number']],
      ['websites', 'Website', ['Website', 'Web Page', 'URL']],
    ] as const) {
      for (let i = 1; i <= 8; i++) {
        const label = get(cap + ' ' + i + ' - Label', cap + ' ' + i + ' - Type')
        const value = get(cap + ' ' + i + ' - Value', ...(i === 1 ? first : []))
        if (value) c[key].push({ label, value })
      }
    }
    for (let i = 1; i <= 8; i++) {
      const a = blankAddress()
      a.label = get('Address ' + i + ' - Label', 'Address ' + i + ' - Type')
      for (const [key, field] of addrCols) {
        const alias =
          key === 'region'
            ? ['State', 'State/Province']
            : key === 'postalCode'
              ? ['ZIP', 'Zip Code', 'Postal Code']
              : [field]
        a[key] = get('Address ' + i + ' - ' + field, ...(i === 1 ? alias : []))
      }
      if (!a.street)
        a.street = get('Address ' + i + ' - Formatted', ...(i === 1 ? ['Address'] : []))
      if (Object.keys(a).some((k) => k !== 'label' && a[k as keyof ContactAddress]))
        c.addresses.push(a)
    }
    const tags = Array.from({ length: 32 }, (_, i) => get('Tag ' + (i + 1))).filter(Boolean)
    c.tags = tags.length
      ? tags
      : get('Labels', 'Group Membership', 'Categories')
          .split(/\s*:::\s*/)
          .filter(Boolean)
    try {
      out.contacts.push(normalizeContact(c, true))
    } catch {
      out.skipped++
    }
  }
  return out
}
export function contactsCSV(contacts: Contact[]) {
  const fields: [string, (c: Contact) => string][] = [
    ['Inlark CSV Version', () => '1'],
    ...columns.map(([key, header]): [string, (c: Contact) => string] => [header, (c) => c[key]]),
  ]
  for (const [key, cap] of [
    ['emails', 'Email'],
    ['phones', 'Phone'],
    ['websites', 'Website'],
  ] as const) {
    const count = Math.max(1, ...contacts.map((c) => c[key].length))
    for (let i = 0; i < count; i++) {
      fields.push(
        [cap + ' ' + (i + 1) + ' - Label', (c) => c[key][i]?.label ?? ''],
        [cap + ' ' + (i + 1) + ' - Value', (c) => c[key][i]?.value ?? ''],
      )
    }
  }
  for (let i = 0; i < Math.max(1, ...contacts.map((c) => c.addresses.length)); i++) {
    for (const [key, cap] of [['label', 'Label'], ...addrCols] as const)
      fields.push(['Address ' + (i + 1) + ' - ' + cap, (c) => c.addresses[i]?.[key] ?? ''])
  }
  for (let i = 0; i < Math.max(0, ...contacts.map((c) => c.tags.length)); i++)
    fields.push(['Tag ' + (i + 1), (c) => c.tags[i] ?? ''])
  const quote = (cell: string) => '"' + (risk(cell) ? "'" + cell : cell).replace(/"/g, '""') + '"'
  return (
    '\uFEFF' +
    [
      fields.map(([title]) => quote(title)).join(','),
      ...contacts.map((c) => fields.map(([, value]) => quote(value(c))).join(',')),
    ].join('\r\n') +
    '\r\n'
  )
}
export function importContacts(text: string, filename: string) {
  return /\.vcf$|\.vcard$/i.test(filename) || /^\s*(?:\uFEFF)?BEGIN:VCARD/i.test(text)
    ? parseVCard(text)
    : parseCSV(text)
}
