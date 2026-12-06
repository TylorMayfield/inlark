import { Switch } from '@inlark/ui'
import { useId, useState } from 'react'
import { setRemoteImagesAllowed, useRemoteImagesAllowed } from './remote-images'

export function ReadingSettings() {
  const allowed = useRemoteImagesAllowed()
  const [saveError, setSaveError] = useState(false)
  const heading = useId()
  return (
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
  )
}
