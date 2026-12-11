import { useSyncExternalStore } from 'react'

export type InboxStyle = 'standard' | 'notched'

/** Shared with the web inbox's Display options, so both remember the same choice. */
const key = 'mail-inbox-style'
const changed = 'mail-inbox-style-changed'

export function inboxStyle(): InboxStyle {
  try {
    return localStorage.getItem(key) === 'notched' ? 'notched' : 'standard'
  } catch {
    return 'standard'
  }
}

/** Only publish a preference after it has been saved successfully. */
export function setInboxStyle(style: InboxStyle): boolean {
  try {
    localStorage.setItem(key, style)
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

export function useInboxStyle(): InboxStyle {
  return useSyncExternalStore(subscribe, inboxStyle, () => 'standard')
}
