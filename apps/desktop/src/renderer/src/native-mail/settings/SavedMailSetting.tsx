import { Notice, Switch } from '@inlark/ui'
import { useState } from 'react'
import type { SavedMailStatus } from '../contracts'
import { useNativeMailCache, useNativeMailServices } from '../runtime'
import { savedMailKey, useSavedMailStatus } from '../search/useSavedMail'

const size = (bytes: number) =>
  bytes < 1e9 ? `${Math.max(1, Math.round(bytes / 1e6))} MB` : `${(bytes / 1e9).toFixed(1)} GB`

/** What is saved, how much room it takes, and why there isn't more when it stopped. */
export function savedMailSummary({ enabled, accounts }: SavedMailStatus): string {
  if (!enabled || !accounts.length) return ''
  const sum = (key: 'saved' | 'remaining' | 'bytes') =>
    accounts.reduce((total, account) => total + account[key], 0)
  const paused = (phase: string) => accounts.some((account) => account.phase === phase)
  const left = sum('remaining')
  return [
    `${sum('saved').toLocaleString('en-US')} emails, ${size(sum('bytes'))}.`,
    paused('unavailable')
      ? 'It couldn’t be opened, so searches go to Gmail.'
      : paused('disk_full')
        ? 'Paused because this disk is almost full.'
        : left && paused('limited')
          ? 'Older mail continues tomorrow, to stay within Gmail’s daily limit.'
          : left && paused('waiting')
            ? 'Continues when Gmail can be reached.'
            : left
              ? `Saving ${left.toLocaleString('en-US')} more.`
              : '',
  ]
    .filter(Boolean)
    .join(' ')
}

export function SavedMailSetting() {
  const { saved } = useNativeMailServices()
  const { client } = useNativeMailCache()
  const status = useSavedMailStatus()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!saved || !status) return null
  const summary = savedMailSummary(status)
  async function change(enabled: boolean) {
    setBusy(true)
    setFailed(false)
    try {
      await saved!.setEnabled(enabled)
    } catch {
      setFailed(true)
    }
    await client.invalidateQueries({ queryKey: savedMailKey })
    setBusy(false)
  }
  return (
    <div className="native-settings-row">
      <div>
        <h4>Instant search</h4>
        <p>
          Keep an encrypted copy of your emails’ text on this device, so search answers as you type
          and works offline. Attachments aren’t copied. Turning this off deletes the copy.
        </p>
        {summary && <p className="mt-1 tabular-nums">{summary}</p>}
        {failed && <Notice className="mt-2">Couldn’t change this setting. Try again.</Notice>}
      </div>
      <Switch
        aria-label="Instant search"
        checked={status.enabled}
        disabled={busy}
        onCheckedChange={(next) => void change(next)}
      />
    </div>
  )
}
