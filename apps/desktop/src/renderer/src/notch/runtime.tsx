import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { isGentle, withAlert, withoutExpired, type NotchAlert } from './model'

/** How long an alert stays open before it folds away, in milliseconds. */
const unfoldedFor = 10_000

function useNotchController() {
  const [alerts, setAlerts] = useState<readonly NotchAlert[]>([])
  /** The alert that opened the notch by itself. */
  const [unfolded, setUnfolded] = useState('')
  const [held, hold] = useState(false)

  const announce = useCallback((alert: NotchAlert) => {
    setAlerts((before) => withAlert(before, alert))
    setUnfolded((before) => (before && isGentle(alert) ? before : alert.id))
  }, [])
  const withdraw = useCallback((ids: readonly string[]) => {
    setAlerts((before) =>
      before.some(({ id }) => ids.includes(id))
        ? before.filter(({ id }) => !ids.includes(id))
        : before,
    )
  }, [])

  useEffect(() => {
    if (!unfolded || held) return
    let timer: ReturnType<typeof setTimeout>
    // Time only counts while someone is here to see it.
    const count = () => {
      clearTimeout(timer)
      timer = setTimeout(() => setUnfolded(''), unfoldedFor)
    }
    const stop = () => clearTimeout(timer)
    if (document.hasFocus()) count()
    window.addEventListener('focus', count)
    window.addEventListener('blur', stop)
    return () => {
      stop()
      window.removeEventListener('focus', count)
      window.removeEventListener('blur', stop)
    }
  }, [unfolded, held])

  // One that has gone no longer keeps the next from opening.
  useEffect(() => {
    if (unfolded && !alerts.some(({ id }) => id === unfolded)) setUnfolded('')
  }, [alerts, unfolded])

  useEffect(() => {
    if (!alerts.length) return
    const look = () => setAlerts((before) => withoutExpired(before, Date.now()))
    const timer = setInterval(look, 15_000)
    window.addEventListener('focus', look)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', look)
    }
  }, [alerts.length])

  const fold = useCallback(() => setUnfolded(''), [])
  const calls = useMemo(() => ({ announce, withdraw }), [announce, withdraw])
  const state = useMemo(
    () => ({ alerts, unfolded: alerts.find(({ id }) => id === unfolded), hold, fold }),
    [alerts, unfolded, fold],
  )
  return { calls, state }
}

type Controller = ReturnType<typeof useNotchController>
// Apart, so that screens sending alerts don't redraw with every one.
const NotchCalls = createContext<Controller['calls'] | null>(null)
const NotchState = createContext<Controller['state'] | null>(null)

export function NotchProvider({ children }: { children: ReactNode }) {
  const { calls, state } = useNotchController()
  return (
    <NotchCalls.Provider value={calls}>
      <NotchState.Provider value={state}>{children}</NotchState.Provider>
    </NotchCalls.Provider>
  )
}

/** Where to send alerts, or null on systems without a notch. */
export const useNotch = () => useContext(NotchCalls)

export function useNotchState() {
  const value = useContext(NotchState)
  if (!value) throw new Error('The notch requires NotchProvider.')
  return value
}
