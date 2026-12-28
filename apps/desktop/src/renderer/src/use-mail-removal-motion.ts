import { useLayoutEffect, useRef, type RefObject } from 'react'

type RowSnapshot = {
  key: string
  element: HTMLElement
  top: number
  left: number
  width: number
  height: number
  hovered: boolean
}
type Snapshot = {
  container: HTMLElement
  scope: string
  capturedAt: number
  scrollTop: number
  rows: RowSnapshot[]
}
type Exit = { keys: Set<string>; stop: () => void }

// One curve for everything that moves, so the closing edge and the rows behind it stay together.
const closing = { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
const fading = { duration: 120, easing: 'ease-out', fill: 'forwards' as const }

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** A copy to fade out. It must never duplicate focus targets or DOM identities. */
function copyOf({ element, hovered }: RowSnapshot) {
  const copy = element.cloneNode(true) as HTMLElement
  for (const node of [copy, ...copy.querySelectorAll<HTMLElement>('*')]) {
    node.removeAttribute('id')
    node.removeAttribute('data-mail-motion')
    node.removeAttribute('data-mail-row')
    node.removeAttribute('data-mail-bundle')
  }
  copy.dataset.mailExit = hovered ? 'hovered' : ''
  return copy
}

/**
 * Mail leaving a list fades and drifts aside while the rows below close the gap. The list itself
 * has already changed: this only draws over it, so it never holds up the change, the keyboard or
 * the next removal, which carries on from wherever the rows are.
 */
export function useMailRemovalMotion(list: RefObject<HTMLDivElement | null>, scope: string) {
  const snapshot = useRef<Snapshot | undefined>(undefined)
  const exits = useRef(new Set<Exit>())
  const slides = useRef<Animation[]>([])

  function stopSlides() {
    slides.current.forEach((animation) => animation.cancel())
    slides.current = []
  }
  function stop() {
    snapshot.current = undefined
    stopSlides()
    for (const exit of [...exits.current]) exit.stop()
  }

  useLayoutEffect(() => () => stop(), [scope])
  useLayoutEffect(() => {
    const before = snapshot.current
    if (!before && !exits.current.size) return
    const container = list.current
    const rows = Array.from(container?.querySelectorAll<HTMLElement>('[data-mail-motion]') ?? [])
    const current = new Map(rows.map((row) => [row.dataset.mailMotion!, row]))
    // A fast failure can restore a message before its exit finishes.
    for (const exit of [...exits.current])
      if ([...exit.keys].some((key) => current.has(key))) {
        exit.stop()
        stopSlides()
      }
    if (!before) return
    if (
      before.container !== container ||
      before.scope !== scope ||
      !container ||
      performance.now() - before.capturedAt > 1000
    ) {
      stop()
      return
    }
    const leaving = before.rows.filter((row) => !current.has(row.key))
    if (!leaving.length) return
    snapshot.current = undefined
    // Rows still moving were captured where they appeared; measure where they belong now.
    stopSlides()
    if (reducedMotion()) return

    // Read every position before writing any style.
    const bounds = container.getBoundingClientRect()
    const visible = (top: number, height: number) =>
      top + height > bounds.top && top < bounds.bottom
    const now = new Map<string, { top: number; height: number }>()
    for (const [key, element] of current) {
      const { top, height } = element.getBoundingClientRect()
      now.set(key, { top, height })
    }

    // Neighbours that leave together close as one gap.
    const gaps: { rows: RowSnapshot[]; shift: number; close?: number }[] = []
    let shift = before.scrollTop - container.scrollTop
    let gap: (typeof gaps)[number] | undefined
    for (const row of before.rows) {
      const place = now.get(row.key)
      if (!place) {
        if (!gap) gaps.push((gap = { rows: [], shift }))
        gap.rows.push(row)
        continue
      }
      // How far the row below travels past the gap's own movement is how much of it closes.
      shift = place.top - row.top
      if (gap) gap.close = gap.shift - shift
      gap = undefined
    }

    const layer = document.createElement('div')
    layer.setAttribute('aria-hidden', 'true')
    layer.inert = true
    Object.assign(layer.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      width: '100%',
      height: '0',
      pointerEvents: 'none',
    })
    // Beside the rows, so the copies keep the column's widths.
    const host = container.firstElementChild ?? container
    host.append(layer)
    const origin = layer.getBoundingClientRect()
    const running: Animation[] = []
    for (const { rows: gone, shift: offset, close } of gaps) {
      const shown = gone.filter((row) => visible(row.top, row.height))
      if (!shown.length) continue
      const top = gone[0].top
      const last = gone[gone.length - 1]
      const height = last.top + last.height - top
      const block = document.createElement('div')
      Object.assign(block.style, {
        position: 'absolute',
        top: `${top - origin.top}px`,
        left: '0',
        width: '100%',
        height: `${height}px`,
      })
      for (const row of shown) {
        const copy = copyOf(row)
        Object.assign(copy.style, {
          position: 'absolute',
          top: `${row.top - top}px`,
          left: `${row.left - origin.left}px`,
          width: `${row.width}px`,
          height: `${row.height}px`,
          margin: '0',
        })
        block.append(copy)
        running.push(
          copy.animate(
            [
              { opacity: 1, translate: '0 0' },
              { opacity: 0, translate: '-20px 0' },
            ],
            fading,
          ),
        )
      }
      layer.append(block)
      const cut = Math.max(0, Math.min(height, close ?? 0))
      running.push(
        block.animate(
          [
            { translate: '0 0', clipPath: 'inset(0 -24px 0 -24px)' },
            { translate: `0 ${offset}px`, clipPath: `inset(0 -24px ${cut}px -24px)` },
          ],
          { ...closing, fill: 'forwards' },
        ),
      )
    }

    const previous = new Map(before.rows.map((row) => [row.key, row]))
    let carried = 0
    for (const [key, element] of current) {
      const place = now.get(key)!
      const row = previous.get(key)
      // A row that wasn't here before arrives with the one above it.
      const delta = row ? row.top - place.top : carried
      carried = delta
      if (Math.abs(delta) < 1) continue
      if (!visible(place.top, place.height) && !visible(place.top + delta, place.height)) continue
      const from = Math.max(-bounds.height, Math.min(bounds.height, delta))
      slides.current.push(
        element.animate([{ translate: `0 ${from}px` }, { translate: '0 0' }], closing),
      )
    }

    const exit: Exit = {
      keys: new Set(leaving.map((row) => row.key)),
      stop: () => {
        running.forEach((animation) => animation.cancel())
        layer.remove()
        window.removeEventListener('resize', stop)
        exits.current.delete(exit)
      },
    }
    exits.current.add(exit)
    window.addEventListener('resize', stop)
    void Promise.all(running.map((animation) => animation.finished)).then(exit.stop, exit.stop)
  })

  /** Call just before mail leaves the list, to remember where everything was. */
  return function prepareRemoval(keys: Iterable<string>) {
    const container = list.current
    if (!container || typeof container.animate !== 'function' || reducedMotion()) {
      stop()
      return
    }
    if (![...keys].length) return
    const rows: RowSnapshot[] = []
    for (const element of container.querySelectorAll<HTMLElement>('[data-mail-motion]')) {
      const { top, left, width, height } = element.getBoundingClientRect()
      if (!height) continue
      const hovered = element.matches(':hover')
      rows.push({ key: element.dataset.mailMotion!, element, top, left, width, height, hovered })
    }
    snapshot.current = {
      container,
      scope,
      capturedAt: performance.now(),
      scrollTop: container.scrollTop,
      rows,
    }
  }
}
