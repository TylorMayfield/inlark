import type { LocalRepositoryStatus, PullRequestOutcome, Repository } from '@inlark/core'
import { Modal } from '@inlark/ui'
import { ExternalLink } from '@inlark/ui/icons'
import { useState } from 'react'
import { useRepositoryServices } from './runtime'
import { repositoryButton, repositoryError } from './presentation'
import { unchangedCommitSnapshot } from './worktree-model'

export function PullRequestDialog({
  repository,
  snapshot,
  current,
  close,
  completed,
  returnFocus,
}: {
  repository: Repository
  snapshot: LocalRepositoryStatus
  current: LocalRepositoryStatus
  close: () => void
  completed: (message: string) => void
  returnFocus: () => HTMLElement | null
}) {
  const services = useRepositoryServices()
  const [title, setTitle] = useState(snapshot.lastCommit ?? '')
  const [body, setBody] = useState('')
  const [base, setBase] = useState(repository.defaultBranch ?? 'main')
  const [draft, setDraft] = useState(true)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<PullRequestOutcome>()
  const [error, setError] = useState('')
  const changed = !unchangedCommitSnapshot(current, snapshot) || current.changes.length > 0
  const head = snapshot.branch ?? ''
  async function submit() {
    if (busy || changed || outcome) return
    setBusy(true)
    setError('')
    try {
      const result = await services.createPullRequest(repository.id, {
        title,
        body,
        base,
        head,
        expectedHead: snapshot.head!,
        draft,
      })
      setOutcome(result)
      if (result.state !== 'uncertain')
        completed(
          result.state === 'created'
            ? `Created pull request #${result.pullRequest.number}.`
            : `Pull request #${result.pullRequest.number} is already open.`,
        )
    } catch (cause) {
      setError(
        repositoryError(
          cause,
          'Could not create the pull request. Your description has been kept.',
        ),
      )
    } finally {
      setBusy(false)
    }
  }
  async function check() {
    setBusy(true)
    setError('')
    try {
      const request = await services.findPullRequest(repository.id, head, base)
      if (request) {
        setOutcome({ state: 'existing', pullRequest: request })
        completed(`Pull request #${request.number} is open.`)
      } else
        setError(
          'GitHub has not returned a matching open pull request yet. Check on GitHub before creating another.',
        )
    } catch (cause) {
      setError(repositoryError(cause, 'Could not check GitHub. Try checking again.'))
    } finally {
      setBusy(false)
    }
  }
  async function open(url: string) {
    try {
      await services.open(url)
    } catch {
      setError('Could not open GitHub in your browser.')
    }
  }
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
      title={
        outcome && outcome.state !== 'uncertain' ? 'Pull request ready' : 'Create pull request'
      }
      description={`${repository.owner}/${repository.name} · ${head} → ${base}`}
      finalFocus={returnFocus}
    >
      {outcome ? (
        <div className="grid gap-4">
          {outcome.state === 'uncertain' ? (
            <>
              <p role="status" className="text-[12px] leading-relaxed text-secondary">
                {outcome.message}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={repositoryButton}
                  disabled={busy}
                  onClick={() => void check()}
                >
                  {busy ? 'Checking…' : 'Check pull request status'}
                </button>
                <button
                  type="button"
                  className={repositoryButton}
                  onClick={() =>
                    void open(`https://github.com/${repository.owner}/${repository.name}/pulls`)
                  }
                >
                  Check on GitHub <ExternalLink size={12} aria-hidden />
                </button>
              </div>
            </>
          ) : (
            <>
              <p role="status" className="text-[13px] font-medium text-strong">
                #{outcome.pullRequest.number} · {outcome.pullRequest.title}
              </p>
              <p className="text-[12px] text-muted">
                {outcome.state === 'created'
                  ? 'Your pull request was created on GitHub.'
                  : 'An open pull request already exists for these branches.'}
              </p>
              <button
                type="button"
                className={repositoryButton + ' justify-self-start'}
                onClick={() => void open(outcome.pullRequest.url)}
              >
                Open on GitHub <ExternalLink size={12} aria-hidden />
              </button>
            </>
          )}
        </div>
      ) : (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
          aria-busy={busy}
        >
          <p className="text-[11px] leading-relaxed text-muted">
            Includes commits already pushed to <strong className="text-secondary">{head}</strong>.
            Creating this request does not push files or merge branches.
          </p>
          <label className="grid gap-2 text-[12px] text-secondary">
            Title
            <input
              autoFocus
              className="repo-worktree-input"
              maxLength={256}
              required
              value={title}
              disabled={busy || changed}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="grid gap-2 text-[12px] text-secondary">
            Description
            <textarea
              className="repo-worktree-input resize-y"
              rows={6}
              maxLength={65536}
              value={body}
              disabled={busy || changed}
              onChange={(event) => setBody(event.target.value)}
              placeholder="What changed? How did you check it?"
            />
          </label>
          <label className="grid gap-2 text-[12px] text-secondary">
            Target branch
            <input
              className="repo-worktree-input font-mono"
              value={base}
              required
              maxLength={200}
              disabled={busy || changed}
              onChange={(event) => setBase(event.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 text-[12px] text-secondary">
            <input
              type="checkbox"
              checked={draft}
              disabled={busy || changed}
              onChange={(event) => setDraft(event.target.checked)}
            />{' '}
            Create as a draft
          </label>
          {changed && (
            <p role="alert" className="text-[12px] text-danger">
              The local branch or staged files changed. Close this dialog and review the latest
              state.
            </p>
          )}
          {error && (
            <p role="alert" className="text-[12px] leading-relaxed text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className={repositoryButton} disabled={busy} onClick={close}>
              Cancel
            </button>
            <button
              type="submit"
              className={
                repositoryButton + ' bg-primary-solid text-white hover:bg-primary-solid/90'
              }
              disabled={busy || changed || !title.trim() || !base.trim() || base === head}
            >
              {busy ? 'Creating…' : draft ? 'Create draft pull request' : 'Create pull request'}
            </button>
          </div>
        </form>
      )}
      {outcome && error && (
        <p role="alert" className="mt-4 text-[12px] leading-relaxed text-danger">
          {error}
        </p>
      )}
    </Modal>
  )
}
