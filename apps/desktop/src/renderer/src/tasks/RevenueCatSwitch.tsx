import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'

/** Off for every task until chosen, and forgotten when Tasks closes. */
export function useRevenueCatSharing() {
  const [connected, setConnected] = useState(false)
  const [shared, setShared] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    let live = true
    void (async () => invoke<boolean>('revenuecat_connected'))().then(
      (value) => live && setConnected(value === true),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [])
  return {
    connected,
    includes: (id: string) => connected && shared.has(id),
    set: (id: string, include: boolean) =>
      setShared((current) => {
        const next = new Set(current)
        if (include) next.add(id)
        else next.delete(id)
        return next
      }),
  }
}

export function RevenueCatSwitch({
  assistant,
  checked,
  disabled,
  onChange,
}: {
  assistant: string
  checked: boolean
  disabled: boolean
  onChange: (include: boolean) => void
}) {
  return (
    <label className="tasks-share">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span>Include RevenueCat</span>
      <small>
        {checked ? `Your metrics will be sent to ${assistant}.` : 'Your metrics are not sent.'}
      </small>
    </label>
  )
}
