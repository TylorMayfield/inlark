import { Select, Switch } from '@inlark/ui'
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
  const styleHeading = useId()
  const styleLabel = useId()
  const [saveError, setSaveError] = useState(false)
  const [preloadSaveError, setPreloadSaveError] = useState(false)
  const heading = useId()
  const preloadHeading = useId()
  const preloadLabel = useId()
  return (
    <div className="native-settings-reading">
      <section aria-labelledby={styleHeading}>
        <div className="native-settings-section-title">
          <h3 id={styleHeading}>Inbox</h3>
          <span>All accounts · This device</span>
        </div>
        <div className="native-settings-reading-row">
          <div>
            <h4 id={styleLabel}>Inbox style</h4>
            <p>Notched sets the inbox title into a tab cut into the mail list’s corner.</p>
          </div>
          <Select
            aria-labelledby={styleLabel}
            className="native-settings-preload-count"
            value={style}
            options={inboxStyleOptions}
            onValueChange={(value) => setStyleSaveError(!setInboxStyle(value as InboxStyle))}
          />
        </div>
        {styleSaveError && (
          <p className="native-add-account-error" role="alert">
            Couldn’t save the inbox style. Try again.
          </p>
        )}
      </section>
      <section aria-labelledby={heading}>
        <div className="native-settings-section-title">
          <h3 id={heading}>Images</h3>
          <span>All accounts · This device</span>
        </div>
        <div className="native-settings-reading-row">
          <div>
            <h4>Load remote images by default</h4>
            <p>Automatically show linked images when you open an email.</p>
          </div>
          <Switch
            aria-label="Load remote images by default"
            checked={allowed}
            onCheckedChange={(next) => setSaveError(!setRemoteImagesAllowed(next))}
          />
        </div>
        <p className="native-settings-reading-note">
          Remote images load directly from the sender’s servers and may let them know when you open
          their email. Images included in the email itself can still appear with this setting off.
        </p>
        {saveError && (
          <p className="native-add-account-error" role="alert">
            Couldn’t save this preference. Try again.
          </p>
        )}
      </section>
      <section aria-labelledby={preloadHeading}>
        <div className="native-settings-section-title">
          <h3 id={preloadHeading}>Preloading</h3>
          <span>All accounts · This device</span>
        </div>
        <div className="native-settings-reading-row">
          <div>
            <h4 id={preloadLabel}>Emails to preload</h4>
            <p>Keep recent inbox emails ready to open.</p>
          </div>
          <Select
            aria-labelledby={preloadLabel}
            className="native-settings-preload-count"
            value={String(preloadCount)}
            options={preloadOptions}
            onValueChange={(value) => setPreloadSaveError(!setMailPreloadCount(Number(value)))}
          />
        </div>
        <p className="native-settings-reading-note">
          Downloads email content in the background as your inbox updates. Higher counts use more
          storage and data. Preloading leaves emails unread and doesn’t load remote images.
        </p>
        {preloadSaveError && (
          <p className="native-add-account-error" role="alert">
            Couldn’t save the preload count. Try again.
          </p>
        )}
      </section>
    </div>
  )
}
