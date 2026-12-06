import { describe, expect, it } from 'vitest'
import { replyDraftPrompt, replyEmailContext } from '../apps/desktop/src/renderer/src/codex-reply'

describe('Codex reply drafting', () => {
  it('requests only a reply body, preserving the gist as data', () => {
    const gist = 'Say Friday works.\nAsk for the "agenda".'
    const prompt = replyDraftPrompt(gist)
    expect(prompt).toContain(JSON.stringify(gist))
    expect(prompt).toContain('Return only the reply body as plain text')
    expect(prompt).toContain('do not invent facts')
    expect(new TextEncoder().encode(prompt).length).toBeLessThanOrEqual(4000)
  })

  it.each([' ', 'a\0b', '😀'.repeat(751), '\u0001'.repeat(700)])(
    'rejects empty or oversized encoded prompts before native invocation',
    (gist) => {
      expect(() => replyDraftPrompt(gist)).toThrow()
    },
  )

  it('includes the original and history with sender attribution, newest context first', () => {
    const context = replyEmailContext(
      { subject: 'Friday', from: 'Jamie', text: 'Does Friday work?' },
      [
        { from: 'Alex', date: 'Monday', text: 'I am available this week.' },
        { from: 'Jamie', date: 'Tuesday', text: 'Let’s arrange a call.' },
      ],
    )
    expect(context.text).toContain('Message being answered:\nDoes Friday work?')
    expect(context.text).toContain('Alex, Monday:\nI am available this week.')
    expect(context.text.indexOf('Jamie, Tuesday')).toBeLessThan(
      context.text.indexOf('Alex, Monday'),
    )
    expect(context.truncated).toBe(false)
  })

  it('reports incomplete history and bounds UTF-8 text without losing the original first', () => {
    const context = replyEmailContext(
      { subject: 'Friday', from: 'Jamie', text: 'Please send the agenda.' },
      [{ from: 'Alex', date: 'Monday', text: '😀'.repeat(6000) }],
    )
    expect(new TextEncoder().encode(context.text).length).toBeLessThanOrEqual(12000)
    expect(context.text).toContain('Please send the agenda.')
    expect(context.text).not.toContain('�')
    expect(context.truncated).toBe(true)
    expect(replyEmailContext({ subject: '', from: '', text: 'Original' }, [], true).truncated).toBe(
      true,
    )
  })
})
