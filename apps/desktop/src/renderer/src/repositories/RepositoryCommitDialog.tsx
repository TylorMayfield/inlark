import type { LocalRepositoryStatus, RepositoryCommit } from '@inlark/core'
import { Modal } from '@inlark/ui'
import { useState } from 'react'
import { repositoryButton } from './presentation'
import { unchangedCommitSnapshot } from './worktree-model'

export function RepositoryCommitDialog({
  snapshot,
  current,
  busy,
  error,
  commit,
  close,
  returnFocus,
}: {
  snapshot: LocalRepositoryStatus
  current: LocalRepositoryStatus
  busy: boolean
  error: string
  commit: (commit: RepositoryCommit) => Promise<boolean>
  close: () => void
  returnFocus: () => HTMLElement | null
}) {
  const [message, setMessage] = useState('')
  const [name, setName] = useState(snapshot.author?.name ?? '')
  const [email, setEmail] = useState(snapshot.author?.email ?? '')
  const changed = !unchangedCommitSnapshot(current, snapshot)
  const count = snapshot.changes.filter((file) => file.index).length
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
      title="Commit staged changes"
      description={`${count} staged ${count === 1 ? 'file' : 'files'} on ${snapshot.branch}. This commit stays on your device until you push.`}
      finalFocus={returnFocus}
    >
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (changed || busy) return
          if (
            await commit({
              message,
              author: { name, email },
              expectedHead: snapshot.head,
              expectedIndex: snapshot.indexVersion,
              expectedBranch: snapshot.branch!,
            })
          )
            close()
        }}
      >
        <label className="grid gap-2 text-[12px] text-secondary">
          Commit message
          <textarea
            autoFocus
            className="repo-worktree-input resize-y"
            rows={4}
            maxLength={32000}
            required
            value={message}
            disabled={busy || changed}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Describe what changed and why"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-2 text-[12px] text-secondary">
            Author name
            <input
              className="repo-worktree-input"
              value={name}
              required
              maxLength={200}
              disabled={busy || changed}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="grid gap-2 text-[12px] text-secondary">
            Author email
            <input
              type="email"
              className="repo-worktree-input"
              value={email}
              required
              maxLength={320}
              disabled={busy || changed}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
        </div>
        {changed && (
          <p role="alert" className="text-[12px] text-danger">
            The branch or staging area changed. Close this dialog and review the latest staged files
            before committing.
          </p>
        )}
        {error && !changed && (
          <p role="alert" className="text-[12px] text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className={repositoryButton} disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            type="submit"
            className={repositoryButton + ' bg-primary-solid text-white hover:bg-primary-solid/90'}
            disabled={busy || changed || !message.trim() || !name.trim() || !email.trim()}
          >
            {busy ? 'Committing…' : `Commit ${count} ${count === 1 ? 'file' : 'files'}`}
          </button>
        </div>
      </form>
    </Modal>
  )
}
