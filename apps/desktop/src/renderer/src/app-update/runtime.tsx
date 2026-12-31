import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { readyToRestart } from '../before-restart'
import type { AppUpdateServices } from './contracts'

const everyMinute = 60_000

function useAppUpdateController(services: AppUpdateServices) {
  const [waiting, setWaiting] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [problem, setProblem] = useState('')
  const busy = useRef(false)

  useEffect(() => {
    let active = true
    const look = () =>
      void services.waiting().then(
        (build) => active && setWaiting(!!build),
        () => {
          /* Asked again in a minute. */
        },
      )
    look()
    const timer = setInterval(look, everyMinute)
    window.addEventListener('focus', look)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('focus', look)
    }
  }, [services])

  const restart = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    setRestarting(true)
    setProblem('')
    try {
      const ready = await readyToRestart()
      if (ready === true) return await services.install()
      setProblem(ready)
    } catch (cause) {
      setProblem(typeof cause === 'string' ? cause : 'Couldn’t update inlark. Try again.')
    }
    busy.current = false
    setRestarting(false)
  }, [services])

  return useMemo(
    () => ({ waiting, restarting, problem, restart }),
    [waiting, restarting, problem, restart],
  )
}

const AppUpdateContext = createContext<ReturnType<typeof useAppUpdateController> | null>(null)

export function AppUpdateProvider({
  services,
  children,
}: {
  services: AppUpdateServices
  children: ReactNode
}) {
  return (
    <AppUpdateContext.Provider value={useAppUpdateController(services)}>
      {children}
    </AppUpdateContext.Provider>
  )
}

/** Null where inlark can't update itself. */
export function useAppUpdate() {
  return useContext(AppUpdateContext)
}
