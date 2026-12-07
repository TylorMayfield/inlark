import { useState } from 'react'
import { IconButton, Modal } from '@inlark/ui'
import { Settings } from '@inlark/ui/icons'
import { useRepositoryServices } from '../repositories/runtime'
import { TestConfiguration } from '../repositories/testing/TestConfiguration'
import type { QaSnapshot } from '../repositories/testing/qa-hub-model'
import { checkActive } from '../repositories/testing/model'
import { repositoryError } from '../repositories/presentation'

export function QaScanSettings({
  snapshot,
  refresh,
}: {
  snapshot: QaSnapshot
  refresh: () => Promise<void>
}) {
  const services = useRepositoryServices()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!snapshot.environment) return null
  const running =
    snapshot.runs.some((run) => checkActive(run.state)) ||
    snapshot.tasks.some((task) => task.state === 'running')
  return (
    <>
      <IconButton label="Scanner settings" disabled={running} onClick={() => setOpen(true)}>
        <Settings size={14} aria-hidden />
      </IconButton>
      <Modal
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value)
        }}
        title="Scanner settings"
        className="qa-hub-settings-modal"
      >
        {error && (
          <p className="qa-hub-error" role="alert">
            {error}
          </p>
        )}
        <TestConfiguration
          repositoryId={snapshot.app.repository.id}
          value={snapshot.environment.configuration}
          busy={busy}
          close={() => setOpen(false)}
          closeLabel="Done"
          save={async (value) => {
            setBusy(true)
            setError('')
            try {
              await services.checks.configure(snapshot.app.repository.id, value)
              await refresh()
              return true
            } catch (cause) {
              setError(
                repositoryError(cause, 'Scanner settings could not be saved. Your draft was kept.'),
              )
              return false
            } finally {
              setBusy(false)
            }
          }}
        />
      </Modal>
    </>
  )
}
