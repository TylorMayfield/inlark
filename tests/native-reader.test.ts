import { createElement, type ComponentProps } from '../apps/desktop/node_modules/react'
import { renderToStaticMarkup } from '../apps/desktop/node_modules/react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { NativeBody } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import { messageSnippet } from '../apps/desktop/src/renderer/src/native-mail/formatting'

const body: NativeBody = {
  id: 'selected',
  threadId: 'thread',
  subject: 'Your message is ready',
  from: [{ name: 'Sender', email: 'sender@example.test' }],
  hasAttachment: false,
  textBody: 'The selected email is readable.',
}
const idle = { error: false, fetching: false, updatedAt: 0 }

describe('folded message text', () => {
  const snippet = (textBody: string | null, htmlBody?: string) =>
    messageSnippet({ ...body, textBody, htmlBody })

  it('keeps the opening words on one line and leaves out quoted mail', () => {
    expect(snippet('Sounds good.\n\nSam\n\nOn Mon, Dec 21, Maya wrote:\n> Can we ship?')).toBe(
      'Sounds good. Sam',
    )
    expect(
      snippet('Yes.\nOn Mon, Dec 21, 2026 at 9:00 AM Maya\n<maya@example.test> wrote:\n> Hi'),
    ).toBe('Yes.')
    expect(snippet('> Can we ship?\nYes, today.')).toBe('Yes, today.')
  })

  it('still shows something when a message is only a quote', () => {
    expect(snippet('> Can we ship?')).toBe('> Can we ship?')
  })

  it('reads messages that only have HTML', () => {
    expect(snippet(null, '<p>Hello <b>there</b></p>')).toBe('Hello there')
  })
})

describe('native message reader loading feedback', async () => {
  vi.stubGlobal('location', { search: '', protocol: 'file:' })
  vi.stubGlobal('window', {})
  const { NativeReader } =
    await import('../apps/desktop/src/renderer/src/native-mail/reader/NativeReader')
  vi.unstubAllGlobals()

  function render(overrides: Partial<ComponentProps<typeof NativeReader>> = {}) {
    return renderToStaticMarkup(
      createElement(NativeReader, {
        accountId: 'account',
        selected: body.id,
        selectedItem: body,
        provider: 'gmail',
        message: { ...idle, value: body },
        conversation: { ...idle, fetching: true },
        conversationEnabled: true,
        thread: { before: [], after: [], hiddenBefore: 0, hiddenAfter: 0 },
        sent: false,
        loadThreadMessages: () => {},
        toolbarActions: [],
        readerMenu: [],
        optionsTrigger: { current: null },
        closeLabel: 'Close message',
        closeMessage: () => {},
        ...overrides,
      }),
    )
  }

  it.each([true, false])(
    'keeps an opened email ready while uncached conversation history is fetching=%s',
    (fetching) => {
      const markup = render({ conversation: { ...idle, fetching } })
      expect(markup).toContain(body.textBody)
      expect(markup).not.toContain('Loading conversation')
      expect(markup).not.toContain('reader-conversation-status')
      expect(markup).not.toContain('message-body-loading')
    },
  )

  it('keeps cached history ready during a background refresh, even if that refresh failed', () => {
    const markup = render({
      conversation: {
        ...idle,
        value: { messages: [body], truncated: false },
        fetching: true,
        error: true,
      },
    })
    expect(markup).toContain(body.textBody)
    expect(markup).not.toContain('Loading conversation')
    expect(markup).not.toContain('reader-conversation-status')
  })

  it('still explains unavailable history without hiding the selected message', () => {
    const markup = render({ conversation: { ...idle, error: true } })
    expect(markup).toContain(body.textBody)
    expect(markup).toContain('The rest of this conversation couldn’t be loaded.')
    expect(markup).not.toContain('Loading conversation')
  })

  it('does not show history feedback when conversation loading is disabled', () => {
    const markup = render({
      conversationEnabled: false,
      conversation: { ...idle, error: true },
    })
    expect(markup).toContain(body.textBody)
    expect(markup).not.toContain('reader-conversation-status')
  })

  it('retains the message placeholder until the selected email itself is available', () => {
    const markup = render({ message: { ...idle, fetching: true } })
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('message-body-loading')
    expect(markup).not.toContain(body.textBody)
  })

  it('shows a message load error instead of a loading placeholder when the email fails', () => {
    const markup = render({ message: { ...idle, error: true } })
    expect(markup).toContain('This message couldn’t be loaded.')
    expect(markup).not.toContain('message-body-loading')
  })
})
