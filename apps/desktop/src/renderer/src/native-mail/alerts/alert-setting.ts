import { useSyncExternalStore } from 'react'

const key = 'native-mail-alerts'
const changed = 'native-mail-alerts-changed'

export function mailAlertsOn(): boolean {
  try {
    return localStorage.getItem(key) !== 'off'
  } catch {
    return true
  }
}

/** Only publish a preference after it has been saved successfully. */
export function setMailAlertsOn(on: boolean): boolean {
  try {
    localStorage.setItem(key, on ? 'on' : 'off')
  } catch {
    return false
  }
  window.dispatchEvent(new Event(changed))
  return true
}

function subscribe(callback: () => void) {
  window.addEventListener(changed, callback)
  return () => window.removeEventListener(changed, callback)
}

export function useMailAlertsOn(): boolean {
  return useSyncExternalStore(subscribe, mailAlertsOn, () => true)
}
