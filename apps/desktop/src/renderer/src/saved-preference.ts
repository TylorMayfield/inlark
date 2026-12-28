import { useCallback, useState, type SetStateAction } from 'react'

// The prefix is older than this name; changing it would forget everything already saved.
const storageKey = (scope: string, name: string) => `inlark.repository-view.v1:${scope}:${name}`

/** Removes a preference with the account or feature that owned it. */
export function forgetSavedPreference(scope: string, name: string) {
  try {
    localStorage.removeItem(storageKey(scope, name))
  } catch {
    /* Nothing was saved. */
  }
}

/** For moving a preference between scopes; screens use the hook below. */
export function readSavedPreference<T>(
  scope: string,
  name: string,
  valid: (value: unknown) => value is T,
): T | undefined {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey(scope, name)) ?? 'null')
    return valid(value) ? value : undefined
  } catch {
    return undefined
  }
}
export function writeSavedPreference(scope: string, name: string, value: unknown) {
  try {
    localStorage.setItem(storageKey(scope, name), JSON.stringify(value))
  } catch {
    /* Session use still works without persistent browser storage. */
  }
}

/** View preferences kept in browser storage, grouped by the account or feature that owns them. */
export function useSavedPreference<T>(
  scope: string,
  name: string,
  fallback: T,
  valid: (value: unknown) => value is T,
) {
  const key = storageKey(scope, name)
  function read(): T {
    try {
      const raw = localStorage.getItem(key)
      if (raw) {
        const value: unknown = JSON.parse(raw)
        if (valid(value)) return value
      }
    } catch {
      /* Preferences must not prevent opening a screen. */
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
