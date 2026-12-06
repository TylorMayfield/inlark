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
    classList = { remove: vi.fn() }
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
  container.children = [departing, survivor]
  vi.stubGlobal('document', { createElement: () => new Node() })
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: reducedMotion }))
  const prepare = useMailRemovalMotion({ current: container as unknown as HTMLDivElement }, 'inbox')
  cleanup = effects[0]() || undefined
  const commit = () => effects[1]()
  return { container, departing, survivor, animations, prepare, commit }
}

describe('mail removal motion', () => {
  it('keeps the squash when removing a row clamps the viewport to a shorter list', () => {
    const view = mailbox()
    view.prepare(['departing'])
    view.container.children = [view.survivor]
    view.container.scrollTop = 60
    view.survivor.top = 200
    view.commit()

    expect(view.animations).toHaveLength(2)
    expect(view.survivor.animate).toHaveBeenCalledWith(
      [{ translate: '0 -40px' }, { translate: '0 0' }],
      expect.any(Object),
    )
    // The browser delivers its layout-driven scroll event after the layout effect.
    view.container.dispatchEvent(new Event('scroll'))
    expect(view.animations.every((animation) => animation.cancel.mock.calls.length === 0)).toBe(
      true,
    )
    expect(view.container.children[1].removed).toBe(false)
  })

  it('still cancels the visual copy when the user actually moves the viewport', () => {
    const view = mailbox()
    view.prepare(['departing'])
    view.container.children = [view.survivor]
    view.commit()
    const overlay = view.container.children[1]

    view.container.scrollTop -= 10
    view.container.dispatchEvent(new Event('scroll'))
    expect(view.animations.every((animation) => animation.cancel.mock.calls.length === 1)).toBe(
      true,
    )
    expect(overlay.removed).toBe(true)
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
