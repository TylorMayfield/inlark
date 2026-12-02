import { describe, expect, it } from 'vitest'
import { mailLink } from '../apps/desktop/src/renderer/src/native-mail-html'

describe('native email link routing', () => {
  it('canonicalizes ordinary absolute web links', () => {
    expect(mailLink('HTTP://example.test')).toBe('http://example.test/')
    expect(mailLink('https://example.test/report?utm=x&b=2#pricing')).toBe(
      'https://example.test/report?utm=x&b=2#pricing',
    )
  })

  it.each([
    '//example.test/redirect',
    'https:example.test',
    'https://a:b@example.test/',
    'https://example.test/report\n',
    'https://\\example.test',
    'file:///tmp/file',
    'mailto:someone@example.test',
    'javascript:void(0)',
    'data:text/plain,hi',
    'https://example.test/' + 'a'.repeat(8192),
  ])('rejects non-web, misleading, or oversized URLs: %.64s', (value) => {
    expect(mailLink(value)).toBeNull()
  })
})
