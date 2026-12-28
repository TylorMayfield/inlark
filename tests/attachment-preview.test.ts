import { describe, expect, it } from 'vitest'
import {
  imageType,
  previewKind,
  previewText,
} from '../apps/desktop/src/renderer/src/native-mail/attachment-preview'

const kind = (filename: string, contentType = 'application/octet-stream') =>
  previewKind({ id: '1', filename, contentType })
const bytes = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0))

describe('attachment previews', () => {
  it('knows which files it can show', () => {
    expect(kind('Guide.PDF')).toBe('pdf')
    expect(kind('photo.jpeg')).toBe('image')
    expect(kind('plan.docx')).toBe('word')
    expect(kind('team.csv')).toBe('text')
    expect(kind('attachment-2', 'application/pdf')).toBe('pdf')
    expect(kind('attachment-3', 'image/png')).toBe('image')
  })

  it('offers nothing for web pages, drawings with code, archives and older Office files', () => {
    for (const name of ['page.html', 'logo.svg', 'files.zip', 'old.doc', 'sheet.xlsx', 'run.exe'])
      expect(kind(name, 'image/png'), name).toBeNull()
    expect(kind('attachment-4', 'text/html')).toBeNull()
    expect(kind('attachment-5', 'image/svg+xml')).toBeNull()
  })

  it('reads a picture’s format from its contents', () => {
    expect(imageType(bytes('\x89PNG\r\n\x1a\n'))).toBe('image/png')
    expect(imageType(bytes('\xff\xd8\xff\xe0'))).toBe('image/jpeg')
    expect(imageType(bytes('RIFF1234WEBPVP8 '))).toBe('image/webp')
    expect(imageType(bytes('\0\0\0\x18ftypheic'))).toBe('image/heic')
    expect(imageType(bytes('<svg onload="x()">'))).toBeNull()
    expect(imageType(new Uint8Array())).toBeNull()
  })

  it('reads text in common encodings and stops at a sensible length', () => {
    expect(previewText(new TextEncoder().encode('Café')).text).toBe('Café')
    expect(previewText(bytes('Caf\xe9')).text).toBe('Café')
    expect(previewText(bytes('\xff\xfeH\0i\0')).text).toBe('Hi')
    expect(previewText(new Uint8Array(500_001).fill(65))).toMatchObject({ shortened: true })
  })
})
