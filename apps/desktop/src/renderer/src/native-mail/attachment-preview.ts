import type { NativeAttachment } from './contracts'

export type PreviewKind = 'image' | 'pdf' | 'word' | 'text'

const extensions: Record<string, PreviewKind> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  bmp: 'image',
  avif: 'image',
  heic: 'image',
  heif: 'image',
  pdf: 'pdf',
  docx: 'word',
  txt: 'text',
  text: 'text',
  md: 'text',
  csv: 'text',
  tsv: 'text',
  log: 'text',
  json: 'text',
  xml: 'text',
  yaml: 'text',
  yml: 'text',
}
const types: Record<string, PreviewKind> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'word',
  'application/json': 'text',
  'text/plain': 'text',
  'text/csv': 'text',
  'text/markdown': 'text',
}

/** What the app can show a file as. The name decides, and the type only when the name says nothing. */
export function previewKind(file: NativeAttachment): PreviewKind | null {
  const extension = /\.([a-z0-9]{1,8})$/i.exec(file.filename)?.[1]?.toLowerCase()
  if (extension) return extensions[extension] ?? null
  const type = file.contentType.toLowerCase()
  if (/^image\/(?:png|jpe?g|gif|webp|bmp|avif|hei[cf])$/.test(type)) return 'image'
  return types[type] ?? null
}

/** The real format of a picture, read from its first bytes. Senders' labels are not trusted. */
export function imageType(bytes: Uint8Array): string | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end))
  if (ascii(0, 4) === '\x89PNG') return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return 'image/gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (ascii(0, 2) === 'BM') return 'image/bmp'
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12)
    if (/^avi[fs]$/.test(brand)) return 'image/avif'
    if (/^(?:hei[cxms]|hev[cx]|mif1|msf1)$/.test(brand)) return 'image/heic'
  }
  return null
}

const maxText = 500_000
/** Older files are often not UTF-8, so anything that isn't valid is read as Windows text. */
export function previewText(bytes: Uint8Array): { text: string; shortened: boolean } {
  const utf16 =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : null
  let text: string
  try {
    text = new TextDecoder(utf16 ?? 'utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes)
  }
  return { text: text.slice(0, maxText), shortened: text.length > maxText }
}
