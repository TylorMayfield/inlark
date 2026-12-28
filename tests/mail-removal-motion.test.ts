import { afterEach, describe, expect, it, vi } from 'vitest'

const { effects } = vi.hoisted(() => ({ effects: [] as (() => void | (() => void))[] }))
vi.mock('../apps/desktop/node_modules/react', () => ({
  useRef: (current: unknown) => ({ current }),
  useLayoutEffect: (effect: () => void | (() => void)) => effects.push(effect),
}))

import { useMailRemovalMotion } from '../apps/desktop/src/renderer/src/use-mail-removal-motion'

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  effects.length = 0
  vi.unstubAllGlobals()
})

function mailbox(reducedMotion = false) {
  const animations: { cancel: ReturnType<typeof vi.fn>; finished: Promise<void> }[] = []
  class Node extends EventTarget {
    dataset: Record<string, string> = {}
    style = {}
    firstElementChild = null
    left = 0
    width = 300
    matches = () => false
    children: Node[] = []
    top = 0
    height = 40
    scrollTop = 100
    scrollLeft = 0
    clientTop = 0
    removed = false
    querySelectorAll = () => this.children.filter((child) => child.dataset.mailMotion)
    getBoundingClientRect = () => ({
      top: this.top,
      bottom: this.top + this.height,
      height: this.height,
      left: this.left,
      width: this.width,
    })
    setAttribute() {}
    removeAttribute(name: string) {
      if (name === 'data-mail-motion') delete this.dataset.mailMotion
    }
    append(node: Node) {
      this.children.push(node)
    }
    remove() {
      this.removed = true
    }
    cloneNode() {
      const clone = new Node()
      clone.dataset = { ...this.dataset }
      return clone
    }
    animate = vi.fn(() => {
      const animation = { cancel: vi.fn(), finished: new Promise<void>(() => {}) }
      animations.push(animation)
      return animation
    })
  }
  const container = new Node()
  container.height = 200
  const departing = new Node()
  departing.dataset.mailMotion = 'departing'
  departing.top = 120
  const survivor = new Node()
  survivor.dataset.mailMotion = 'survivor'
  survivor.top = 160
  const row = (key: string, top: number) => {
    const node = new Node()
    node.dataset.mailMotion = key
    node.top = top
    return node
  }
  container.children = [departing, survivor]
  vi.stubGlobal('document', { createElement: () => new Node() })
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: reducedMotion }))
  const prepare = useMailRemovalMotion({ current: container as unknown as HTMLDivElement }, 'inbox')
  cleanup = effects[0]() || undefined
  const commit = () => effects[1]()
  return { container, row, departing, survivor, animations, prepare, commit }
}

describe('mail removal motion', () => {
  it('slides the rows below up from where they were while the leaving row fades', () => {
    const view = mailbox()
    view.prepare(['departing'])
    view.container.children = [view.survivor]
    view.survivor.top = 120
    view.commit()

    // The leaving row, the gap it leaves, and the row that fills it.
    expect(view.animations).toHaveLength(3)
    expect(view.survivor.animate).toHaveBeenCalledWith(
      [{ translate: '0 40px' }, { translate: '0 0' }],
      expect.any(Object),
    )
    const gap = view.container.children[1].children[0]
    expect(gap.animate).toHaveBeenCalledWith(
      [
        { translate: '0 0', clipPath: 'inset(0 -24px 0 -24px)' },
        { translate: '0 0px', clipPath: 'inset(0 -24px 40px -24px)' },
      ],
      expect.any(Object),
    )
  })

  it('keeps going when a shorter list or the next focused row moves the viewport', () => {
    const view = mailbox()
    view.prepare(['departing'])
    view.container.children = [view.survivor]
    view.container.scrollTop = 60
    view.survivor.top = 160
    view.commit()
    view.container.dispatchEvent(new Event('scroll'))
    expect(view.animations.every((animation) => !animation.cancel.mock.calls.length)).toBe(true)
    expect(view.container.children[1].removed).toBe(false)
  })

  it('lets a second removal carry on from where the rows are', () => {
    const view = mailbox()
    const last = view.row('last', 200)
    view.container.children = [view.departing, view.survivor, last]
    view.prepare(['departing'])
    view.container.children = [view.survivor, last]
    view.survivor.top = 120
    last.top = 160
    view.commit()
    const first = view.container.children[2]
    // Halfway there when the next one goes.
    view.survivor.top = 140
    last.top = 180
    view.prepare(['survivor'])
    view.container.children = [last, first]
    last.top = 120
    view.commit()
    expect(first.removed).toBe(false)
    expect(last.animate).toHaveBeenLastCalledWith(
      [{ translate: '0 60px' }, { translate: '0 0' }],
      expect.any(Object),
    )
  })

  it('removes the visual copy if a failed action restores the original row', () => {
    const view = mailbox()
    view.prepare(['departing'])
    view.container.children = [view.survivor]
    view.commit()
    const overlay = view.container.children[1]

    view.container.children = [view.departing, view.survivor, overlay]
    view.commit()
    expect(overlay.removed).toBe(true)
    expect(view.animations.every((animation) => animation.cancel.mock.calls.length === 1)).toBe(
      true,
    )
  })

  it('honors reduced motion even when the removal changes the scroll limit', () => {
    const view = mailbox(true)
    view.prepare(['departing'])
    view.container.children = [view.survivor]
    view.container.scrollTop = 60
    view.commit()
    expect(view.animations).toHaveLength(0)
    expect(view.container.children).toEqual([view.survivor])
  })
})
