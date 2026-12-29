import { emailMediaWidthQuery, stableEmailMedia } from './email-media'

// Email documents must size to their contents, never to the iframe viewport that
// those same contents are sizing. Flow-root also contains floats and end margins.
export const emailFrameSizingStyles =
  'html,body{height:auto!important;min-height:0!important;max-height:none!important}' +
  'body{display:flow-root!important;margin:0!important}'

/**
 * Height units refer to the reading viewport, not the email's growing document. Container
 * units count too: with no container around them they measure the same document.
 */
export function emailViewportLengths(value: string, height: number, width: number): string {
  return value.replace(
    /(-?(?:\d*\.)?\d+)(?:[sld]?v|cq)(h|b|min|max)\b/gi,
    (_, amount, unit: string) => {
      const size =
        unit.toLowerCase() === 'min'
          ? Math.min(height, width)
          : unit.toLowerCase() === 'max'
            ? Math.max(height, width)
            : height
      return `${(Number(amount) * size) / 100}px`
    },
  )
}

type ViewportSource = { value: string; applied: string }
// A document can load twice. Keep original units across observer attachments,
// without retaining nodes discarded by doc.open().
const viewportSources = new WeakMap<CSSStyleDeclaration, Map<string, ViewportSource>>()
const mediaSources = new WeakMap<CSSMediaRule, ViewportSource>()

function intrinsicEmailLayout(doc: Document, height: number) {
  // Inline !important sender styles outrank even our final stylesheet rules.
  for (const root of [doc.documentElement, doc.body]) {
    root.style.setProperty('height', 'auto', 'important')
    root.style.setProperty('min-height', '0', 'important')
    root.style.setProperty('max-height', 'none', 'important')
  }
  doc.body.style.setProperty('display', 'flow-root', 'important')
  doc.body.style.setProperty('margin', '0', 'important')
  const lengths: {
    style: CSSStyleDeclaration
    name: string
    source: ViewportSource
    priority: string
  }[] = []
  const media: { rule: CSSMediaRule; source: ViewportSource }[] = []
  const remember = (style: CSSStyleDeclaration) => {
    let sources = viewportSources.get(style)
    if (!sources) {
      sources = new Map()
      viewportSources.set(style, sources)
    }
    for (const name of Array.from(style)) {
      const current = style.getPropertyValue(name)
      const previous = sources.get(name)
      const value = previous?.applied === current ? previous.value : current
      if (emailViewportLengths(value, height, 0) !== value) {
        const source = { value, applied: current }
        sources.set(name, source)
        lengths.push({ style, name, source, priority: style.getPropertyPriority(name) })
      } else sources.delete(name)
    }
  }
  const rules = (list: CSSRuleList) => {
    for (const rule of Array.from(list)) {
      if ('media' in rule && 'conditionText' in rule) {
        const r = rule as CSSMediaRule
        const current = r.conditionText
        const previous = mediaSources.get(r)
        const source = {
          value: previous?.applied === current ? previous.value : current,
          applied: current,
        }
        if (
          /\b(?:height|aspect-ratio|orientation)\b/i.test(source.value) ||
          emailViewportLengths(source.value, height, 0) !== source.value
        ) {
          mediaSources.set(r, source)
          media.push({ rule: r, source })
        }
      }
      if ('style' in rule) remember((rule as CSSStyleRule).style)
      if ('cssRules' in rule) rules((rule as CSSGroupingRule).cssRules)
    }
  }
  for (const sheet of Array.from(doc.styleSheets)) rules(sheet.cssRules)
  for (const element of Array.from(doc.querySelectorAll<HTMLElement>('[style]')))
    remember(element.style)
  return (width: number) => {
    for (const { rule, source } of media) {
      rule.media.mediaText = stableEmailMedia(
        emailViewportLengths(source.value, height, width),
        (feature) => {
          const widthQuery = emailMediaWidthQuery(feature, height)
          return widthQuery
            ? !!doc.defaultView?.matchMedia(widthQuery).matches
            : !!doc.defaultView?.parent.matchMedia(feature).matches
        },
      )
      source.applied = rule.conditionText
    }
    for (const { style, name, source, priority } of lengths) {
      style.setProperty(name, emailViewportLengths(source.value, height, width), priority)
      source.applied = style.getPropertyValue(name)
    }
  }
}

/** Height changes in a row, with nothing new to explain them, that mean an email never settles. */
const restlessChanges = 10
/** An email that stays still this long, in milliseconds, has settled. */
const settledAfter = 1000

/** Keep image loads, quote toggles and width changes responsive without a resize loop. */
export function observeEmailFrameSize(
  frame: HTMLIFrameElement,
  doc: Document,
  minimum = 72,
  maximum = 30000,
): () => void {
  const body = doc.body
  const view = frame.ownerDocument.defaultView
  if (!body || !view) return () => {}
  const root = doc.documentElement
  // While the parent fits the frame, an inner scrollbar must not change the
  // email's viewport width. WebKit can otherwise cross a newsletter breakpoint
  // on every height update, alternating desktop and mobile layouts forever.
  root.style.setProperty('overflow-y', 'hidden', 'important')
  root.style.setProperty('scrollbar-gutter', 'stable', 'important')
  const syncViewportLengths = intrinsicEmailLayout(doc, view.innerHeight)
  let pending: number | undefined
  let disposed = false
  let width = frame.getBoundingClientRect().width
  let previousWidth = width
  // An email can lay itself out differently at each height it is given, and so never
  // settle. Its recent heights show that, and one of them is then kept.
  let recent: number[] = []
  let changedAt = 0
  let held = false
  const release = () => {
    recent = []
    held = false
  }
  syncViewportLengths(width)
  const measure = () => {
    pending = undefined
    if (disposed) return
    // No additive buffer: a viewport-sized body plus even 2px grows on every
    // observer delivery. Padding already belongs to the measured border box.
    // A horizontal scrollbar occupies viewport height, outside the body box.
    const horizontalScrollbar =
      root.clientHeight > 0
        ? Math.max(0, (doc.defaultView?.innerHeight ?? root.clientHeight) - root.clientHeight)
        : 0
    const height = Math.min(
      maximum,
      Math.max(
        minimum,
        body.offsetHeight + horizontalScrollbar,
        body.scrollHeight + horizontalScrollbar,
      ),
    )
    const next = `${height}px`
    if (height > 0 && frame.style.height !== next) {
      const now = performance.now()
      if (now - changedAt > settledAfter) release()
      if (held) return
      changedAt = now
      recent.push(height)
      if (recent.length > restlessChanges) {
        held = true
        // The smallest leaves no blank space, and scrolling inside reaches the rest.
        root.style.setProperty('overflow-y', 'auto', 'important')
        frame.style.height = `${Math.min(...recent.slice(-4))}px`
        return
      }
    } else if (held) return
    // Very large messages still need an inner scrollbar beyond the safety cap.
    const overflow = height >= maximum ? 'auto' : 'hidden'
    if (root.style.getPropertyValue('overflow-y') !== overflow)
      root.style.setProperty('overflow-y', overflow, 'important')
    if (height > 0 && frame.style.height !== next) frame.style.height = next
  }
  const schedule = () => {
    if (!disposed && pending === undefined) pending = view.requestAnimationFrame(measure)
  }
  const contentChanged = () => {
    release()
    schedule()
  }
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (entry.target === body) schedule()
      else {
        const nextWidth = frame.getBoundingClientRect().width
        if (nextWidth !== width) {
          // Going back and forth between two widths can be the same loop, seen from outside.
          if (nextWidth !== previousWidth) release()
          previousWidth = width
          width = nextWidth
          syncViewportLengths(width)
          schedule()
        }
      }
    }
  })
  observer.observe(body)
  // Frame height is our output; only changes to its width require remeasurement.
  observer.observe(frame)
  doc.addEventListener('load', contentChanged, true)
  doc.addEventListener('error', contentChanged, true)
  doc.addEventListener('toggle', contentChanged, true)
  measure()
  return () => {
    disposed = true
    observer.disconnect()
    if (pending !== undefined) view.cancelAnimationFrame(pending)
    doc.removeEventListener('load', contentChanged, true)
    doc.removeEventListener('error', contentChanged, true)
    doc.removeEventListener('toggle', contentChanged, true)
  }
}
