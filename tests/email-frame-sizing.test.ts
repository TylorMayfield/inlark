import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  emailViewportLengths,
  observeEmailFrameSize,
} from '../apps/desktop/src/renderer/src/email-frame-sizing'

afterEach(() => vi.unstubAllGlobals())

function reader(viewportValue?: string, mediaCondition?: string) {
  let contentHeight = 240.75
  let width = 600
  let overflow = 0
  const jobs = new Map<number, FrameRequestCallback>()
  let id = 0
  const view = {
    innerHeight: 800,
    requestAnimationFrame: vi.fn((callback: FrameRequestCallback) => {
      jobs.set(++id, callback)
      return id
    }),
    cancelAnimationFrame: vi.fn((job: number) => jobs.delete(job)),
  }
  const properties = new Map<string, string>()
  const rootStyle = {
    setProperty: vi.fn((name: string, value: string) => properties.set(name, value)),
    getPropertyValue: (name: string) => properties.get(name) ?? '',
  }
  const viewportStyle = Object.assign(['min-height'], {
    getPropertyValue: () => viewportValue ?? '',
    getPropertyPriority: () => 'important',
    setProperty: (_name: string, value: string) => {
      viewportValue = value
    },
  })
  const body = {
    style: rootStyle,
    get offsetHeight() {
      return Math.round(contentHeight)
    },
    get scrollHeight() {
      return overflow
    },
    getBoundingClientRect: () => ({ height: contentHeight }),
  }
  let condition = mediaCondition ?? ''
  const mediaRule = {
    get conditionText() {
      return condition
    },
    media: {
      set mediaText(value: string) {
        condition = value
      },
    },
    cssRules: [],
  }
  const doc = Object.assign(new EventTarget(), {
    body,
    documentElement: { style: rootStyle },
    styleSheets: mediaCondition ? [{ cssRules: [mediaRule] }] : [],
    querySelectorAll: () => (viewportValue ? [{ style: viewportStyle }] : []),
  }) as unknown as Document
  const write = vi.fn()
  const style = {
    get height() {
      return height
    },
    set height(value: string) {
      height = value
      write(value)
    },
  }
  let height = '150px'
  const frame = {
    style,
    ownerDocument: { defaultView: view },
    getBoundingClientRect: () => ({ width }),
  } as unknown as HTMLIFrameElement
  let notify: ResizeObserverCallback
  const disconnect = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        notify = callback
      }
      observe() {}
      disconnect = disconnect
    },
  )
  const stop = observeEmailFrameSize(frame, doc)
  return {
    frame,
    doc,
    write,
    stop,
    disconnect,
    jobs,
    rootOverflow: () => properties.get('overflow-y'),
    viewportValue: () => viewportValue,
    mediaCondition: () => condition,
    overflow: (value: number) => {
      overflow = value
    },
    content: (value: number) => {
      contentHeight = value
    },
    width: (value: number) => {
      width = value
    },
    resize: (target = body) => notify([{ target } as ResizeObserverEntry], {} as ResizeObserver),
    flush: () => {
      const callbacks = [...jobs.values()]
      jobs.clear()
      callbacks.forEach((callback) => callback(0))
    },
  }
}

describe('email frame sizing', () => {
  it('reserves the actual horizontal scrollbar height without accumulating it', () => {
    const r = reader()
    Object.defineProperty(r.doc, 'defaultView', { value: { innerHeight: 200 } })
    Object.defineProperty(r.doc.documentElement, 'clientHeight', { value: 184 })
    r.content(180)
    for (let i = 0; i < 10; i++) {
      r.resize()
      r.flush()
    }
    expect(r.frame.style.height).toBe('196px')
    expect(r.write).toHaveBeenCalledTimes(2)
    r.stop()
  })
  it('suppresses inner vertical scrollbars while fitting the email, and restores them at the cap', () => {
    const r = reader()
    expect(r.rootOverflow()).toBe('hidden')
    r.content(50000)
    r.resize()
    r.flush()
    expect(r.frame.style.height).toBe('30000px')
    expect(r.rootOverflow()).toBe('auto')
    r.content(500)
    r.resize()
    r.flush()
    expect(r.frame.style.height).toBe('500px')
    expect(r.rootOverflow()).toBe('hidden')
    r.stop()
  })

  it('uses layout pixels when WebKit reports a scaled body rectangle', () => {
    const r = reader()
    r.content(600)
    r.doc.body.getBoundingClientRect = () => ({ height: 450 }) as DOMRect
    r.resize()
    r.flush()
    expect(r.frame.style.height).toBe('600px')
    r.stop()
  })
  it('normalizes height-dependent units in width media queries across repeated loads and resizes', () => {
    const r = reader(undefined, '(min-width:100vh) or (min-width:100vmin)')
    expect(r.mediaCondition()).toBe('(min-width:800px) or (min-width:600px)')
    r.stop()
    const stop = observeEmailFrameSize(r.frame, r.doc)
    r.width(320)
    r.resize(r.frame as never)
    r.flush()
    expect(r.mediaCondition()).toBe('(min-width:800px) or (min-width:320px)')
    stop()
  })
  it('keeps original viewport units across repeated frame loads and later width changes', () => {
    const r = reader('100vmin')
    expect(r.viewportValue()).toBe('600px')
    r.stop()
    const stop = observeEmailFrameSize(r.frame, r.doc)
    r.width(320)
    r.resize(r.frame as never)
    r.flush()
    expect(r.viewportValue()).toBe('320px')
    stop()
  })
  it('anchors height-dependent viewport units outside the frame, preserving width units', () => {
    expect(emailViewportLengths('calc(100vh - 20px)', 800, 600)).toBe('calc(800px - 20px)')
    expect(emailViewportLengths('50dvh 20svh 10lvh 5vb', 800, 600)).toBe('400px 160px 80px 40px')
    expect(emailViewportLengths('100cqh 50cqb 50cqmin 50cqmax 50cqw', 800, 600)).toBe(
      '800px 400px 300px 400px 50cqw',
    )
    expect(emailViewportLengths('50vmin 50vmax 100vw 25%', 800, 600)).toBe('300px 400px 100vw 25%')
  })

  it('includes visible content overflowing a fixed-height sender wrapper', () => {
    const r = reader()
    r.content(50)
    r.overflow(400)
    r.resize()
    r.flush()
    expect(r.frame.style.height).toBe('400px')
    r.stop()
  })
  it('settles at intrinsic content height without accumulating padding or repeated writes', () => {
    const r = reader()
    expect(r.frame.style.height).toBe('241px')
    for (let i = 0; i < 30; i++) {
      r.resize()
      r.flush()
    }
    expect(r.write).toHaveBeenCalledTimes(1)
    r.resize(r.frame as never)
    expect(r.jobs.size).toBe(0)
    r.stop()
  })

  it('stops an email that keeps switching between two layouts, with all of it reachable', () => {
    const r = reader()
    for (let i = 0; i < 60; i++) {
      r.content(i % 2 ? 900 : 5000)
      r.resize()
      r.flush()
    }
    expect(r.write.mock.calls.length).toBeLessThan(15)
    expect(r.frame.style.height).toBe('900px')
    expect(r.rootOverflow()).toBe('auto')
    r.stop()
  })

  it('stops an email that grows with its own frame', () => {
    const r = reader()
    for (let i = 0; i < 60; i++) {
      r.content(parseFloat(r.frame.style.height) + 38)
      r.resize()
      r.flush()
    }
    expect(parseFloat(r.frame.style.height)).toBeLessThan(700)
    expect(r.rootOverflow()).toBe('auto')
    r.stop()
  })

  it('stops when the space around an email keeps switching between two widths', () => {
    const r = reader()
    for (let i = 0; i < 60; i++) {
      r.width(i % 2 ? 600 : 585)
      r.content(i % 2 ? 900 : 700)
      r.resize(r.frame as never)
      r.flush()
    }
    expect(r.write.mock.calls.length).toBeLessThan(15)
    r.stop()
  })

  it('fits a stopped email again once its content or the window really changes', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(5000)
    const r = reader()
    const spin = () => {
      for (let i = 0; i < 40; i++) {
        r.content(i % 2 ? 900 : 5000)
        r.resize()
        r.flush()
      }
      expect(r.rootOverflow()).toBe('auto')
    }
    const settles = (height: number) => {
      r.flush()
      expect(r.frame.style.height).toBe(`${height}px`)
      expect(r.rootOverflow()).toBe('hidden')
    }
    spin()
    r.content(400)
    r.doc.dispatchEvent(new Event('toggle'))
    settles(400)
    spin()
    r.content(500)
    r.width(320)
    r.resize(r.frame as never)
    settles(500)
    spin()
    now.mockReturnValue(9000)
    r.content(600)
    r.resize()
    settles(600)
    r.stop()
    now.mockRestore()
  })

  it('follows a long run of images that each change the height', () => {
    const r = reader()
    for (let i = 1; i <= 40; i++) {
      r.content(300 + i * 50)
      r.doc.dispatchEvent(new Event('load'))
      r.flush()
    }
    expect(r.frame.style.height).toBe('2300px')
    expect(r.rootOverflow()).toBe('hidden')
    r.stop()
  })

  it('coalesces image loads and quote changes, and allows content to shrink', () => {
    const r = reader()
    r.content(800)
    r.doc.dispatchEvent(new Event('load'))
    r.resize()
    r.resize()
    expect(r.jobs.size).toBe(1)
    r.flush()
    expect(r.frame.style.height).toBe('800px')
    r.content(110)
    r.doc.dispatchEvent(new Event('toggle'))
    r.flush()
    expect(r.frame.style.height).toBe('110px')
    r.stop()
  })

  it('remeasures width changes and keeps the existing minimum and safety cap', () => {
    const r = reader()
    r.content(420)
    r.width(320)
    r.resize(r.frame as never)
    r.flush()
    expect(r.frame.style.height).toBe('420px')
    r.content(12)
    r.resize()
    r.flush()
    expect(r.frame.style.height).toBe('72px')
    r.content(50000)
    r.resize()
    r.flush()
    expect(r.frame.style.height).toBe('30000px')
    r.stop()
  })

  it('cancels queued sizing and removes load listeners when leaving a message', () => {
    const r = reader()
    r.resize()
    r.stop()
    expect(r.disconnect).toHaveBeenCalledOnce()
    expect(r.jobs.size).toBe(0)
    r.doc.dispatchEvent(new Event('load'))
    r.resize()
    expect(r.jobs.size).toBe(0)
  })
})
