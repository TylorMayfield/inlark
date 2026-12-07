import { describe, expect, it } from 'vitest'
import { mailLink } from '../apps/desktop/src/renderer/src/native-mail-html'

describe('native email link routing', () => {
  it('canonicalizes ordinary absolute web links', () => {
    expect(mailLink('HTTP://example.test')).toBe('http://example.test/')
    expect(mailLink('https://example.test/report?utm=x&b=2#pricing')).toBe(
      'https://example.test/report?utm=x&b=2#pricing',
    )
  })

  it('accepts protocol-relative links and browser-valid formatting in sender addresses', () => {
    expect(mailLink('//example.test/redirect?a=1&b=2')).toBe(
      'https://example.test/redirect?a=1&b=2',
    )
    expect(mailLink(' \nhttps://example.test/report\t ')).toBe('https://example.test/report')
    expect(mailLink('https://example.test/weekly report?name=Jane Doe')).toBe(
      'https://example.test/weekly%20report?name=Jane%20Doe',
    )
  })

  it.each([
    '//a:b@example.test/redirect',
    'https:example.test',
    'https://a:b@example.test/',
    'https://example.test/re\nport',
    'https://\\example.test',
    'file:///tmp/file',
    'mailto:someone@example.test',
    'javascript:void(0)',
    'data:text/plain,hi',
    'https://example.test/' + 'a'.repeat(8192),
    'https://example.test/' + 'é'.repeat(2000),
  ])('rejects non-web, misleading, or oversized URLs: %.64s', (value) => {
    expect(mailLink(value)).toBeNull()
  })
})
