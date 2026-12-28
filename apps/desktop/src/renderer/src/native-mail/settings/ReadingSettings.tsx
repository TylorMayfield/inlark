import { Select, Switch, Notice } from '@inlark/ui'
import { useId, useState } from 'react'
import { setRemoteImagesAllowed, useRemoteImagesAllowed } from './remote-images'
import { setInboxStyle, useInboxStyle, type InboxStyle } from './inbox-style'
import { mailPreloadCounts, setMailPreloadCount, useMailPreloadCount } from '../preload-count'

const inboxStyleOptions = [
  { value: 'standard', label: 'Standard' },
  { value: 'notched', label: 'Notched' },
]

const preloadOptions = mailPreloadCounts.map((count) => ({
  value: String(count),
  label: count === 0 ? 'Off' : `${count} emails`,
}))

export function ReadingSettings() {
  const allowed = useRemoteImagesAllowed()
  const preloadCount = useMailPreloadCount()
  const style = useInboxStyle()
  const [styleSaveError, setStyleSaveError] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [preloadSaveError, setPreloadSaveError] = useState(false)
  const styleLabel = useId()
  const preloadLabel = useId()
  return (
    <div className="native-settings-reading">
      <div className="native-settings-list">
        <div className="native-settings-row">
          <div>
            <h4 id={styleLabel}>Screen style</h4>
            <p>Notched sets each screen’s title into a tab cut into its corner.</p>
          </div>
          <Select
            aria-labelledby={styleLabel}
            className="native-settings-select"
            value={style}
            options={inboxStyleOptions}
            onValueChange={(value) => setStyleSaveError(!setInboxStyle(value as InboxStyle))}
          />
        </div>
        <div className="native-settings-row">
          <div>
            <h4>Load remote images</h4>
            <p>
              Show linked images when you open an email. Senders may be able to tell that you opened
              it. Images inside the email itself can appear either way.
            </p>
          </div>
          <Switch
            aria-label="Load remote images"
            checked={allowed}
            onCheckedChange={(next) => setSaveError(!setRemoteImagesAllowed(next))}
          />
        </div>
        <div className="native-settings-row">
          <div>
            <h4 id={preloadLabel}>Emails to preload</h4>
            <p>
              Keep recent inbox emails ready to open. They stay unread, and remote images aren’t
              loaded. Higher counts use more storage and data.
            </p>
          </div>
          <Select
            aria-labelledby={preloadLabel}
            className="native-settings-select"
            value={String(preloadCount)}
            options={preloadOptions}
            onValueChange={(value) => setPreloadSaveError(!setMailPreloadCount(Number(value)))}
          />
        </div>
      </div>
      {styleSaveError && <Notice>{'Couldn’t save the screen style. Try again.'}</Notice>}
      {saveError && <Notice>{'Couldn’t save the image setting. Try again.'}</Notice>}
      {preloadSaveError && <Notice>{'Couldn’t save the preload count. Try again.'}</Notice>}
      <p className="native-settings-footnote">These apply to all your accounts on this device.</p>
    </div>
  )
}
