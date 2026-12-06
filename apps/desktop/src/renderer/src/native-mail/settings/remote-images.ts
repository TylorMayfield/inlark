import { useSyncExternalStore } from 'react'

const key = 'native-mail-remote-images'
const changed = 'native-mail-remote-images-changed'

export function remoteImagesAllowed(): boolean {
  try {
    return localStorage.getItem(key) === 'true'
  } catch {
    return false
  }
}

/** Only publish a preference after it has been saved successfully. */
export function setRemoteImagesAllowed(allowed: boolean): boolean {
  try {
    localStorage.setItem(key, String(allowed))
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

export function useRemoteImagesAllowed(): boolean {
  return useSyncExternalStore(subscribe, remoteImagesAllowed, () => false)
}
