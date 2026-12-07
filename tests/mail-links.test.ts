import { describe, expect, it } from 'vitest'
import { mailTextParts } from '../apps/desktop/src/renderer/src/mail-links'

describe('links in plain-text emails', () => {
  it('preserves the text while linking web addresses, query strings, and fragments', () => {
    const text = 'Read https://example.test/report?token=a&b=2#details.\nOr www.example.test/help!'
    const parts = mailTextParts(text)
    expect(parts.map((part) => part.text).join('')).toBe(text)
    expect(parts.filter((part) => part.url)).toEqual([
      {
        text: 'https://example.test/report?token=a&b=2#details',
        url: 'https://example.test/report?token=a&b=2#details',
      },
      { text: 'www.example.test/help', url: 'https://www.example.test/help' },
    ])
  })

  it('keeps balanced brackets inside a URL and leaves surrounding punctuation outside it', () => {
    const text = '(https://example.test/wiki/Link_(topic)). [https://example.test/path].'
    expect(
      mailTextParts(text)
        .filter((part) => part.url)
        .map((part) => part.url),
    ).toEqual(['https://example.test/wiki/Link_(topic)', 'https://example.test/path'])
    expect(
      mailTextParts(text)
        .map((part) => part.text)
        .join(''),
    ).toBe(text)
  })

  it('handles uppercase schemes, escaped markup, and single-character paths', () => {
    const text = '<HTTPS://example.test/a> "WWW.EXAMPLE.TEST" <script>literal</script>'
    const parts = mailTextParts(text)
    expect(parts.filter((part) => part.url).map((part) => part.url)).toEqual([
      'https://example.test/a',
      'https://www.example.test/',
    ])
    expect(parts.map((part) => part.text).join('')).toBe(text)
  })

  it('leaves unsafe, malformed, and credential-bearing addresses as text', () => {
    const text =
      'javascript:alert(1) file:///tmp/test data:text/html,test https://user:secret@example.test/ https:// https://example.test\\evil'
    expect(mailTextParts(text)).toEqual([{ text }])
    expect(mailTextParts('')).toEqual([])
  })

  it('skips oversized tokens and still finds subsequent ordinary links', () => {
    const oversized = 'https://example.test/' + ')'.repeat(100_000)
    const text = oversized + '\nhttps://example.test/next'
    const parts = mailTextParts(text)
    expect(parts.map((part) => part.text).join('')).toBe(text)
    expect(parts.filter((part) => part.url)).toEqual([
      { text: 'https://example.test/next', url: 'https://example.test/next' },
    ])
  })
})
