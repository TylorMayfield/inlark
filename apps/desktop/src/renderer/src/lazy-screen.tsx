import { Notice } from '@inlark/ui'
import { lazy, Suspense, useState, type ComponentType } from 'react'
import { reportCrash } from './event-log/invoke'

const registered = new Set<() => Promise<unknown>>()

function LoadFailed({ retry }: { retry: () => void }) {
  return (
    <Notice
      layout="page"
      className="min-h-0 flex-1"
      title="This screen couldn’t be opened."
      action={{ label: 'Try again', run: retry }}
    >
      Everything else keeps working.
    </Notice>
  )
}

/**
 * A screen whose code stays out of the startup bundle. Once its code has arrived it renders in
 * the same frame, unlike React.lazy, which always shows its fallback first.
 */
export function lazyScreen<P extends object>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | undefined
  let pending: Promise<ComponentType<P>> | undefined
  const preload = () =>
    (pending ??= load().then(
      (component) => (ready = component),
      (cause: unknown) => {
        // Let the next preload or visit try again.
        pending = undefined
        reportCrash(cause)
        throw cause
      },
    ))
  registered.add(preload)
  // A failed download stays inside the screen, so the rest of the workspace keeps working.
  const open = (retry: () => void): ComponentType<P> =>
    ready ??
    (lazy<ComponentType>(() =>
      preload().then(
        (component) => ({ default: component as ComponentType }),
        () => ({ default: () => <LoadFailed retry={retry} /> }),
      ),
    ) as unknown as ComponentType<P>)
  return function Screen(props: P) {
    const retry = () => setComponent(() => open(retry))
    // Kept until a retry: swapping the type would discard the screen's state.
    const [Component, setComponent] = useState<ComponentType<P>>(() => open(retry))
    return (
      <Suspense
        fallback={
          <div role="status" aria-busy="true" className="min-h-0 min-w-0 flex-1">
            <span className="sr-only">Opening…</span>
          </div>
        }
      >
        <Component {...props} />
      </Suspense>
    )
  }
}

/** Fetch the remaining screens one at a time while the app is idle. Returns a cancel function. */
export function preloadScreens(delay = 1500) {
  const queue = [...registered]
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const next = () => {
    const preload = queue.shift()
    if (stopped || !preload) return
    void preload()
      .catch(() => undefined)
      .then(() => {
        // A gap between screens leaves room for input and painting.
        if (!stopped) timer = setTimeout(next, 100)
      })
  }
  timer = setTimeout(next, delay)
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
