import { useCallback, useState, type SetStateAction } from 'react'

/** View preferences are separate from native reports and repository-owned captures. */
export function useRepositoryPreference<T>(
  repositoryId: string,
  name: string,
  fallback: T,
  valid: (value: unknown) => value is T,
) {
  const key = `inlark.repository-view.v1:${repositoryId}:${name}`
  function read(): T {
    try {
      const raw = localStorage.getItem(key)
      if (raw) {
        const value: unknown = JSON.parse(raw)
        if (valid(value)) return value
      }
    } catch {
      /* Preferences must not prevent opening a project. */
    }
    return fallback
  }
  const [stored, setStored] = useState(() => ({ key, value: read() }))
  const value = stored.key === key ? stored.value : read()
  const set = useCallback(
    (action: SetStateAction<T>) => {
      setStored((previous) => {
        const before = previous.key === key ? previous.value : read()
        const next = typeof action === 'function' ? (action as (value: T) => T)(before) : action
        try {
          localStorage.setItem(key, JSON.stringify(next))
        } catch {
          /* Session use still works without persistent browser storage. */
        }
        return { key, value: next }
      })
    },
    [key],
  )
  return [value, set] as const
}
export const stringPreference = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 4000
