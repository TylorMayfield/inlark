import type { LocalRepositoryStatus, RepositoryCommit } from '@inlark/core'
import { Modal } from '@inlark/ui'
import { LoaderCircle, Sparkles } from '@inlark/ui/icons'
import { useEffect, useId, useRef, useState } from 'react'
import { repositoryButton, repositoryError } from './presentation'
import { unchangedCommitSnapshot } from './worktree-model'
import { useAssistantName } from '../CodexControls'

export function RepositoryCommitDialog({
  snapshot,
  current,
  busy,
  error,
  generateMessage,
  commit,
  close,
  returnFocus,
}: {
  snapshot: LocalRepositoryStatus
  current: LocalRepositoryStatus
  busy: boolean
  error: string
  generateMessage: () => Promise<string>
  commit: (commit: RepositoryCommit) => Promise<boolean>
  close: () => void
  returnFocus: () => HTMLElement | null
}) {
  const assistant = useAssistantName()
  const [message, setMessage] = useState('')
  const [name, setName] = useState(snapshot.author?.name ?? '')
  const [email, setEmail] = useState(snapshot.author?.email ?? '')
  const [generating, setGenerating] = useState(false)
  const [generationError, setGenerationError] = useState('')
  const [generated, setGenerated] = useState(false)
  const messageId = useId()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const active = useRef(true)
  const pending = useRef(false)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  useEffect(() => {
    if (!generating && (generated || generationError)) textarea.current?.focus()
  }, [generating, generated, generationError])
  const changed = !unchangedCommitSnapshot(current, snapshot)
  const stale = useRef(changed)
  stale.current = changed
  const count = snapshot.changes.filter((file) => file.index).length

  async function generate() {
    if (pending.current || busy || changed) return
    pending.current = true
    setGenerating(true)
    setGenerationError('')
    try {
      const result = await generateMessage()
      if (active.current && !stale.current) {
        setMessage(result)
        setGenerated(true)
      }
    } catch (cause) {
      if (active.current && !stale.current)
        setGenerationError(
          repositoryError(cause, 'Could not generate a commit message. Try again.'),
        )
    } finally {
      pending.current = false
      if (active.current) {
        setGenerating(false)
      }
    }
  }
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
          if (changed || busy || pending.current) return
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
        <div className="grid gap-2 text-[12px] text-secondary">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor={messageId}>Commit message</label>
            <button
              type="button"
              className={repositoryButton + ' gap-1.5 text-[11px]'}
              disabled={busy || changed || generating}
              onClick={() => void generate()}
              title={`Use ${assistant} to write a message from the staged diff`}
            >
              {generating ? (
                <LoaderCircle size={13} className="motion-safe:animate-spin" aria-hidden />
              ) : (
                <Sparkles size={13} aria-hidden />
              )}
              {generating ? 'Generating…' : `Generate with ${assistant}`}
            </button>
          </div>
          <textarea
            id={messageId}
            ref={textarea}
            autoFocus
            className="repo-worktree-input resize-y"
            rows={4}
            maxLength={32000}
            required
            value={message}
            disabled={busy || changed || generating}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Describe what changed and why"
          />
          <p role="status" className="text-[11px] text-muted" aria-live="polite">
            {generating
              ? `${assistant} is reading your staged changes…`
              : generated
                ? 'Generated from staged changes. Edit before committing.'
                : `Optional: send the staged diff to ${assistant} for a draft.`}
          </p>
          {generationError && !changed && (
            <p role="alert" className="text-[12px] text-danger">
              {generationError}
            </p>
          )}
        </div>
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
            disabled={
              busy || changed || generating || !message.trim() || !name.trim() || !email.trim()
            }
          >
            {busy ? 'Committing…' : `Commit ${count} ${count === 1 ? 'file' : 'files'}`}
          </button>
        </div>
      </form>
    </Modal>
  )
}
