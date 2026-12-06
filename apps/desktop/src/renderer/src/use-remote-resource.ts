import { useEffect, useRef, useState } from 'react'

type Result<T> = { key: string; scope?: string; value?: T; error?: true; errorMessage?: string }

/** Keep a resource readable during refreshes without ever carrying it into another scope. */
export function useRemoteResource<T>(key: string, run: () => Promise<T>, scope = key): Result<T> {
  const [result, setResult] = useState<Result<T>>({ key: '', scope: '' })
  const fn = useRef(run)
  useEffect(() => {
    fn.current = run
  }, [run])
  useEffect(() => {
    if (!key) return
    let active = true
    Promise.resolve()
      .then(() => fn.current())
      .then(
        (value) => {
          if (active) setResult({ key, scope, value })
        },
        (reason: unknown) => {
          if (active)
            setResult((previous) => ({
              key,
              scope,
              value: previous.scope === scope ? previous.value : undefined,
              error: true,
              errorMessage:
                typeof reason === 'string'
                  ? reason
                  : reason instanceof Error
                    ? reason.message
                    : undefined,
            }))
        },
      )
    return () => {
      active = false
    }
  }, [key, scope])
  if (!key) return { key }
  return result.key === key && result.scope === scope
    ? result
    : { key, value: result.scope === scope ? result.value : undefined }
}

/** Background work gets a status only when it lasts long enough to be useful. */
export function useDelayedPending(pending: boolean, scope: string, delay = 200) {
  const [shown, setShown] = useState<string>()
  useEffect(() => {
    setShown(undefined)
    if (!pending) return
    const timer = setTimeout(() => setShown(scope), delay)
    return () => clearTimeout(timer)
  }, [pending, scope, delay])
  return pending && shown === scope
}
