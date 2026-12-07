import { useSyncExternalStore } from 'react'

const key = 'native-mail-preload-count'
const changed = 'native-mail-preload-count-changed'
export const defaultMailPreloadCount = 20
export const mailPreloadCounts = [0, 10, 20, 50, 100, 200] as const

export function validMailPreloadCount(value: number): boolean {
  return mailPreloadCounts.some((count) => count === value)
}

export function mailPreloadCount(): number {
  try {
    const saved = localStorage.getItem(key)
    const count = saved === null || !saved.trim() ? NaN : Number(saved)
    return validMailPreloadCount(count) ? count : defaultMailPreloadCount
  } catch {
    return defaultMailPreloadCount
  }
}

/** Only publish a preference after it has been saved successfully. */
export function setMailPreloadCount(count: number): boolean {
  if (!validMailPreloadCount(count)) return false
  try {
    localStorage.setItem(key, String(count))
  } catch {
    return false
  }
  window.dispatchEvent(new Event(changed))
  return true
}

function subscribe(callback: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) callback()
  }
  window.addEventListener(changed, callback)
  window.addEventListener('storage', storage)
  return () => {
    window.removeEventListener(changed, callback)
    window.removeEventListener('storage', storage)
  }
}

export function useMailPreloadCount(): number {
  return useSyncExternalStore(subscribe, mailPreloadCount, () => defaultMailPreloadCount)
}
