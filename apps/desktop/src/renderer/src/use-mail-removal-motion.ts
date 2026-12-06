import { useLayoutEffect, useRef, type RefObject } from 'react'

type RowSnapshot = { key: string; top: number; height: number; clone?: HTMLElement }
type Snapshot = {
  container: HTMLElement
  scope: string
  capturedAt: number
  rows: RowSnapshot[]
}

/** Animate the optimistic removal without holding up the mail mutation or keyboard focus. */
export function useMailRemovalMotion(list: RefObject<HTMLDivElement | null>, scope: string) {
  const snapshot = useRef<Snapshot | undefined>(undefined)
  const running = useRef<{ keys: Set<string>; stop: () => void } | undefined>(undefined)

  function stop() {
    snapshot.current = undefined
    running.current?.stop()
    running.current = undefined
  }

  useLayoutEffect(() => () => stop(), [scope])
  useLayoutEffect(() => {
    const before = snapshot.current
    const container = list.current
    const rows = Array.from(container?.querySelectorAll<HTMLElement>('[data-mail-motion]') ?? [])
    const current = new Map(rows.map((row) => [row.dataset.mailMotion!, row]))
    // A fast failure can restore a message before its exit finishes.
    if (running.current && [...running.current.keys].some((key) => current.has(key))) {
      running.current.stop()
      running.current = undefined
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
    const leaving = before.rows.filter((row) => row.clone && !current.has(row.key))
    if (!leaving.length) return
    snapshot.current = undefined
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const bounds = container.getBoundingClientRect()
    const layer = document.createElement('div')
    layer.setAttribute('aria-hidden', 'true')
    layer.inert = true
    Object.assign(layer.style, {
      position: 'absolute',
      inset: '0 0 auto',
      height: '0',
      pointerEvents: 'none',
      zIndex: '9',
    })
    const animations: Animation[] = []
    for (const row of leaving) {
      const clone = row.clone!
      clone.dataset.mailExit = ''
      Object.assign(clone.style, {
        position: 'absolute',
        top: `${row.top - bounds.top + container.scrollTop - container.clientTop}px`,
        left: '0',
        width: '100%',
        height: `${row.height}px`,
        minHeight: '0',
        margin: '0',
        overflow: 'hidden',
        backgroundColor: 'var(--bg)',
        transformOrigin: '50% 0%',
        pointerEvents: 'none',
      })
      layer.append(clone)
      animations.push(
        clone.animate(
          [
            { transform: 'scale(1, 1)', opacity: 1, offset: 0 },
            { transform: 'scale(1.012, 0.72)', opacity: 0.8, offset: 0.32 },
            { transform: 'scale(0.96, 0.08)', opacity: 0, offset: 1 },
          ],
          { duration: 180, easing: 'cubic-bezier(0.4, 0, 0.6, 1)', fill: 'forwards' },
        ),
      )
    }
    container.append(layer)
    let previousDelta = 0
    const previousRows = new Map(before.rows.map((row) => [row.key, row]))
    for (const [key, element] of current) {
      const row = previousRows.get(key)
      const delta = row ? row.top - element.getBoundingClientRect().top : previousDelta
      previousDelta = delta
      if (Math.abs(delta) < 1) continue
      // Individual translate leaves the virtual list's positioning transform intact.
      animations.push(
        element.animate([{ translate: `0 ${delta}px` }, { translate: '0 0' }], {
          duration: 220,
          delay: 30,
          fill: 'backwards',
          easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
        }),
      )
    }
    const motionPreference = matchMedia('(prefers-reduced-motion: reduce)')
    const scrollTop = container.scrollTop
    const scrollLeft = container.scrollLeft
    // Removing rows can clamp the viewport to its new scroll limit. Its queued scroll
    // event belongs to this layout, so only a subsequent movement interrupts the exit.
    const scrolled = () => {
      if (container.scrollTop !== scrollTop || container.scrollLeft !== scrollLeft) cancel()
    }
    const playback = {
      keys: new Set(leaving.map((row) => row.key)),
      stop: () => {
        animations.forEach((animation) => animation.cancel())
        layer.remove()
        container.removeEventListener('scroll', scrolled)
        window.removeEventListener('resize', cancel)
        motionPreference.removeEventListener('change', cancel)
      },
    }
    const cancel = () => {
      playback.stop()
      if (running.current === playback) running.current = undefined
    }
    running.current = playback
    container.addEventListener('scroll', scrolled, { passive: true })
    window.addEventListener('resize', cancel)
    motionPreference.addEventListener('change', cancel)
    void Promise.all(animations.map((animation) => animation.finished)).then(cancel, cancel)
  })

  return function prepareRemoval(keys: Iterable<string>) {
    stop()
    const container = list.current
    if (
      !container ||
      typeof container.animate !== 'function' ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return
    const targets = new Set(keys)
    const bounds = container.getBoundingClientRect()
    const rows: RowSnapshot[] = []
    for (const element of container.querySelectorAll<HTMLElement>('[data-mail-motion]')) {
      const rect = element.getBoundingClientRect()
      if (!rect.height) continue
      const key = element.dataset.mailMotion!
      let clone: HTMLElement | undefined
      if (targets.has(key) && rect.bottom > bounds.top && rect.top < bounds.bottom) {
        clone = element.cloneNode(true) as HTMLElement
        clone.classList.remove('selected', 'focused')
        // The visual copy must never duplicate focus targets or DOM identities.
        for (const node of [clone, ...clone.querySelectorAll<HTMLElement>('*')]) {
          node.removeAttribute('id')
          node.removeAttribute('data-mail-motion')
          node.removeAttribute('data-mail-row')
        }
      }
      rows.push({ key, top: rect.top, height: rect.height, clone })
    }
    if (rows.some((row) => row.clone))
      snapshot.current = {
        container,
        scope,
        capturedAt: performance.now(),
        rows,
      }
  }
}
