import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMailShortcuts } from '../apps/desktop/src/renderer/src/native-mail/navigation/useMailShortcuts'

const { effects } = vi.hoisted(() => ({ effects: [] as (() => void)[] }))
vi.mock('../apps/desktop/node_modules/react', () => ({
  useRef: (current: unknown) => ({ current }),
  useLayoutEffect: (run: () => void) => run(),
  useEffect: (run: () => () => void) => effects.push(run()),
}))

class ElementStub {
  dataset: { mailRow?: string } = {}
  constructor(private selector = '') {}
  closest(selectors: string) {
    return this.selector && selectors.split(', ').includes(this.selector) ? this : null
  }
  querySelector() {
    return this
  }
}

describe('native mail delete shortcut', () => {
  let keydown: (event: KeyboardEvent) => void
  const trash = vi.fn()
  const focusedRow = new ElementStub('.native-mail-row')
  const list = {
    contains: vi.fn((row) => row === focusedRow),
    querySelectorAll: () => [],
  }

  function mount(overrides: Partial<Parameters<typeof useMailShortcuts>[0]> = {}) {
    useMailShortcuts({
      calendarOpen: false,
      settingsOpen: false,
      canSearch: true,
      canCompose: true,
      canNavigateList: true,
      list: { current: list as unknown as HTMLDivElement },
      openSettings: vi.fn(),
      closeSettings: vi.fn(),
      search: vi.fn(),
      compose: vi.fn(),
      trash,
      ...overrides,
    })
  }
  function press(key = 'Delete', overrides: Record<string, unknown> = {}) {
    const event = {
      key,
      target: new ElementStub(),
      preventDefault: vi.fn(),
      ...overrides,
    }
    keydown(event as unknown as KeyboardEvent)
    return event
  }

  beforeEach(() => {
    vi.clearAllMocks()
    focusedRow.dataset.mailRow = 'focused-email'
    vi.stubGlobal('Element', ElementStub)
    vi.stubGlobal('document', { activeElement: null })
    vi.stubGlobal('window', {
      addEventListener: vi.fn((_, listener) => {
        keydown = listener
      }),
      removeEventListener: vi.fn(),
    })
  })
  afterEach(() => {
    for (const cleanup of effects.splice(0)) cleanup()
    vi.unstubAllGlobals()
  })

  it.each(['Delete', 'Backspace'])('trashes the current selection with %s', (key) => {
    mount()
    expect(press(key).preventDefault).toHaveBeenCalledOnce()
    expect(trash).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it('opens the newsletters with C, and only from the list that offers them', () => {
    const catchUp = vi.fn()
    mount({ catchUp })
    expect(press('c').preventDefault).toHaveBeenCalledOnce()
    expect(catchUp).toHaveBeenCalledOnce()
    press('c', { target: new ElementStub('input') })
    press('c', { metaKey: true })
    expect(catchUp).toHaveBeenCalledOnce()
  })

  it('leaves C alone when there is nothing to catch up on', () => {
    mount()
    expect(press('c').preventDefault).not.toHaveBeenCalled()
  })

  it('closes the open email with Escape, including from a focused field', () => {
    const closeReader = vi.fn()
    mount({ closeReader })
    expect(
      press('Escape', { target: new ElementStub('input') }).preventDefault,
    ).toHaveBeenCalledOnce()
    expect(closeReader).toHaveBeenCalledOnce()
    expect(trash).not.toHaveBeenCalled()
  })

  it.each([{ canNavigateList: false }, { calendarOpen: true }])(
    'does not close an email while another view owns Escape: %j',
    (options) => {
      const closeReader = vi.fn()
      mount({ closeReader, ...options })
      press('Escape')
      expect(closeReader).not.toHaveBeenCalled()
    },
  )

  it.each([
    'repeat',
    'isComposing',
    'defaultPrevented',
    'metaKey',
    'ctrlKey',
    'altKey',
    'shiftKey',
  ])('does not close the reader when %s is set', (flag) => {
    const closeReader = vi.fn()
    mount({ closeReader })
    press('Escape', { [flag]: true })
    expect(closeReader).not.toHaveBeenCalled()
  })

  it.each(['dialog', '[role="dialog"]', '[role="menu"]', '[role="listbox"]'])(
    'lets %s handle Escape first',
    (selector) => {
      const closeReader = vi.fn()
      mount({ closeReader })
      press('Escape', { target: new ElementStub(selector) })
      expect(closeReader).not.toHaveBeenCalled()
    },
  )

  it('moves between messages with J and K while an open one covers the list', () => {
    const step = vi.fn()
    mount({ step })
    press('j')
    press('k')
    expect(step.mock.calls).toEqual([[1], [-1]])
  })

  it.each([
    ['e', 'archive'],
    ['s', 'star'],
    ['u', 'read'],
  ])('organizes the focused or open message with %s', (key, action) => {
    const organize = vi.fn()
    mount({ organize })
    press(key)
    vi.stubGlobal('document', { activeElement: focusedRow })
    press(key)
    expect(organize.mock.calls).toEqual([
      [action, undefined],
      [action, 'focused-email'],
    ])
  })

  it('replies with R and replies to everyone with A', () => {
    const reply = vi.fn()
    mount({ reply })
    press('r')
    press('a')
    expect(reply.mock.calls).toEqual([
      ['reply', undefined],
      ['replyAll', undefined],
    ])
  })

  it.each([{ metaKey: true }, { ctrlKey: true }, { repeat: true }])(
    'leaves letters alone while typing, held down, or pressed with %j',
    (flags) => {
      const organize = vi.fn()
      const reply = vi.fn()
      mount({ organize, reply })
      for (const key of ['e', 's', 'u', 'r', 'a']) {
        press(key, flags)
        press(key, { target: new ElementStub('textarea') })
      }
      expect(organize).not.toHaveBeenCalled()
      expect(reply).not.toHaveBeenCalled()
    },
  )

  it('passes the focused message in the current list to the trash action', () => {
    mount()
    vi.stubGlobal('document', { activeElement: focusedRow })
    press()
    expect(trash).toHaveBeenCalledExactlyOnceWith('focused-email')
  })

  it('ignores focused rows outside the current mailbox', () => {
    mount()
    const other = new ElementStub('.native-mail-row')
    other.dataset.mailRow = 'another-mailbox'
    vi.stubGlobal('document', { activeElement: other })
    press()
    expect(trash).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it.each([
    'input',
    'textarea',
    'select',
    '[contenteditable]',
    'dialog',
    '[role="dialog"]',
    '[role="menu"]',
  ])('leaves Delete alone in %s', (selector) => {
    mount()
    expect(
      press('Delete', { target: new ElementStub(selector) }).preventDefault,
    ).not.toHaveBeenCalled()
    expect(trash).not.toHaveBeenCalled()
  })

  it.each([
    'metaKey',
    'ctrlKey',
    'shiftKey',
    'altKey',
    'repeat',
    'isComposing',
    'defaultPrevented',
  ])('does not delete when %s is set', (flag) => {
    mount()
    press('Delete', { [flag]: true })
    expect(trash).not.toHaveBeenCalled()
  })

  it.each([
    { calendarOpen: true },
    { settingsOpen: true, canNavigateList: false },
    { canNavigateList: false },
    { trash: undefined },
  ])('keeps deletion disabled for an unavailable mail action: %j', (options) => {
    mount(options)
    expect(press().preventDefault).not.toHaveBeenCalled()
    expect(trash).not.toHaveBeenCalled()
  })
})
