import { createElement, type ComponentProps } from '../apps/desktop/node_modules/react'
import { renderToStaticMarkup } from '../apps/desktop/node_modules/react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type {
  NativeBody,
  NativeMessage,
} from '../apps/desktop/src/renderer/src/native-mail/contracts'
import { NativeMailCache, nativeMailKeys } from '../apps/desktop/src/renderer/src/native-mail-cache'
import { sortFiles } from '../apps/desktop/src/renderer/src/native-mail/message-files'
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

describe('sorting attachments', () => {
  const file = (
    id: string,
    filename: string,
    contentType: string,
    size: number | null,
    cid?: string,
  ) => ({
    id,
    filename,
    contentType,
    size,
    ...(cid ? { contentId: cid } : {}),
  })
  const names = (attachments: NativeBody['attachments'], htmlBody?: string) => {
    const { files, pictures } = sortFiles({ ...body, htmlBody, attachments })
    return { files: files.map((f) => f.id), pictures: pictures.map((f) => f.id) }
  }

  it('sets small pictures apart from attached files, and leaves out those the text shows', () => {
    expect(
      names(
        [
          file('1', 'image001.png', 'image/png', 4_000),
          file('2', 'logo.png', 'image/png', 4_000, 'Logo@mail'),
          file('3', 'mark.gif', 'image/gif', 900, 'a b@mail'),
          file('4', 'agreement.pdf', 'application/pdf', 4_000),
        ],
        '<img src="cid:logo@mail"><img src=cid:a%20b@mail>',
      ),
    ).toEqual({ files: ['4'], pictures: ['1'] })
  })

  it('keeps anything that may matter with the files', () => {
    expect(
      names(
        [
          file('photo', 'image001.png', 'image/png', 900_000),
          file('unplaced', 'logo.png', 'image/png', 4_000, 'other@mail'),
          file('plain', 'receipt.png', 'image/png', 4_000),
          file('unsized', 'image002.png', 'image/png', null),
          file('disguised', 'image003.png', 'application/pdf', 4_000),
        ],
        '<img src="cid:logo@mail"><img src="cid:%zz">',
      ).pictures,
    ).toEqual([])
  })
})

describe('native message reader loading feedback', async () => {
  vi.stubGlobal('location', { search: '', protocol: 'file:' })
  vi.stubGlobal('window', {})
  const { EarlierMessages } =
    await import('../apps/desktop/src/renderer/src/native-mail/reader/Thread')
  const { NativeReader } =
    await import('../apps/desktop/src/renderer/src/native-mail/reader/NativeReader')
  const { AfterInvites } =
    await import('../apps/desktop/src/renderer/src/native-mail/reader/Invites')
  const { NativeMailProvider } =
    await import('../apps/desktop/src/renderer/src/native-mail/runtime')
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

  it('holds the text back while an invite above it is read', () => {
    const invite = { id: '2', filename: 'invite.ics', contentType: 'text/calendar', size: 900 }
    const wait = (saved: boolean) => {
      const cache = new NativeMailCache({
        read: async () => undefined,
        write: async () => {},
        remove: async () => {},
      })
      if (saved) cache.client.setQueryData(nativeMailKeys.invites('account', body.id), [])
      return renderToStaticMarkup(
        createElement(NativeMailProvider, {
          services: { gmail: {} } as never,
          cache,
          children: createElement(AfterInvites, {
            accountId: 'account',
            emailId: body.id,
            attachments: [invite],
            children: body.textBody,
          }),
        }),
      )
    }
    expect(wait(true)).toBe(body.textBody)
    const markup = wait(false)
    expect(markup).toContain('message-body-loading')
    expect(markup).not.toContain(body.textBody)
  })

  describe('earlier messages', () => {
    const past = (count: number, unread: number[] = []): NativeMessage[] =>
      Array.from({ length: count }, (_, n) => ({
        id: `past-${n}`,
        threadId: 'thread',
        from: [{ name: n % 2 ? 'Maya' : 'Theo', email: `p${n % 2}@example.test` }],
        receivedAt: new Date(2020, 0, n + 1, 12).toISOString(),
        keywords: unread.includes(n) ? {} : { $seen: true },
        hasAttachment: false,
      }))
    const earlier = (messages: NativeMessage[], hidden = 0, replyingTo?: string) =>
      renderToStaticMarkup(
        createElement(EarlierMessages, {
          earlier: messages,
          shown: messages.slice(hidden),
          hidden,
          loadMore: () => {},
          replyingTo,
          children: (message: NativeMessage) => createElement('i', { key: message.id }, message.id),
        }),
      )
    const listed = (markup: string) => [...markup.matchAll(/<i>(.*?)<\/i>/g)].map((m) => m[1])

    it('keeps the line’s space before the conversation is known', () => {
      const markup = earlier([])
      expect(markup).toBe('<div class="thread-earlier"></div>')
    })

    it('puts even one earlier message on the line', () => {
      const markup = earlier(past(1))
      expect(listed(markup)).toEqual([])
      expect(markup).toContain('1 earlier message<')
    })

    it('puts every earlier message on one line', () => {
      const markup = earlier(past(8, [1, 2, 7]), 3)
      expect(listed(markup)).toEqual([])
      expect(markup).toContain('8 earlier messages')
      expect(markup).toContain('3 unread')
      expect(markup).toContain('Theo, Maya')
      expect(markup).toContain('aria-expanded="false"')
    })

    it('stays open around a message being answered', () => {
      const markup = earlier(past(5), 0, 'past-1')
      expect(listed(markup)).toHaveLength(5)
      expect(markup).toContain('aria-expanded="true"')
    })
  })
})
