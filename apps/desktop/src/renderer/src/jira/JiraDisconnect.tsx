import { Button, Modal } from '@inlark/ui'
import { useState } from 'react'
import type { JiraAccount } from './contracts'
import { jiraError } from './model'
import { useJira } from './runtime'

export function JiraDisconnect({
  account,
  open,
  onOpenChange,
}: {
  account: JiraAccount
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const jira = useJira()
  const [problem, setProblem] = useState('')
  async function disconnect() {
    try {
      await jira.services.disconnect()
      onOpenChange(false)
      jira.signedIn(null)
    } catch (cause) {
      setProblem(jiraError(cause).message)
    }
  }
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        setProblem('')
      }}
      title="Disconnect Jira?"
      description={`inlark forgets your sign-in for ${account.site}. You’ll need an API key to connect again. Nothing changes in Jira.`}
    >
      {problem && (
        <p role="alert" className="mb-3 text-xs text-danger">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button variant="danger" onClick={() => void disconnect()}>
          Disconnect
        </Button>
      </div>
    </Modal>
  )
}
