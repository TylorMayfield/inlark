import { describe, expect, it } from 'vitest'
import { makeCodexEmailContext } from '../apps/desktop/src/renderer/src/codex-email'

describe('Codex selected-email context', () => {
  it('only creates a bounded display excerpt from the three supplied strings', () => {
    expect(
      makeCodexEmailContext('Update', 'sender@example.test', '  Line 1\r\nSecond\0 line '),
    ).toEqual({
      subject: 'Update',
      from: 'sender@example.test',
      text: 'Line 1\nSecond� line',
      truncated: false,
    })
  })

  it('clips before an incomplete UTF-8 sequence and flags the preview as incomplete', () => {
    const result = makeCodexEmailContext(
      '🎜'.repeat(220),
      'café'.repeat(200),
      'a' + '😀'.repeat(4000),
    )
    const size = (text: string) => new TextEncoder().encode(text).length
    expect(size(result.subject)).toBeLessThanOrEqual(512)
    expect(size(result.from)).toBeLessThanOrEqual(512)
    expect(size(result.text)).toBe(11997)
    expect(result.text).not.toContain('�')
    expect(result.truncated).toBe(true)
  })
})
