import type { LocalRepositoryStatus, RepositoryTaskDraft } from '@inlark/core'
import { ArrowLeft, GitBranch, Plus, Terminal } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import type { useRepositoryTasks } from './useRepositoryTasks'
import { repositoryButton } from './presentation'
import { useRepositoryPreference, stringPreference } from './useRepositoryPreference'
import { TaskConversation } from './TaskConversation'
import { TaskOverview } from './TaskOverview'
import './repository-tasks.css'
import './task-overview.css'

export function RepositoryTasks({
  controller,
  status,
  draft,
  setDraft,
  reviewChanges,
  repositoryId,
  target,
}: {
  controller: ReturnType<typeof useRepositoryTasks>
  status: LocalRepositoryStatus
  draft: RepositoryTaskDraft | null
  setDraft: (draft: RepositoryTaskDraft | null) => void
  reviewChanges: () => void
  repositoryId: string
  target?: { taskId?: string; sequence?: number }
}) {
  const { tasks, busy, error } = controller
  const [selectedId, setSelectedId] = useRepositoryPreference(
    repositoryId,
    'active-task',
    '',
    stringPreference,
  )
  const [view, setView] = useRepositoryPreference<'list' | 'conversation'>(
    repositoryId,
    'task-view',
    'list',
    (value): value is 'list' | 'conversation' => value === 'list' || value === 'conversation',
  )
  const [creating, setCreating] = useState(Boolean(draft))
  const overview = useRef<HTMLElement>(null)
  const listScroll = useRef(0)
  const selected = tasks?.find((task) => task.id === selectedId)
  useEffect(() => {
    if (draft) setCreating(true)
  }, [draft])
  useEffect(() => {
    if (target?.taskId) {
      setSelectedId(target.taskId)
      setCreating(false)
      setView('conversation')
    }
  }, [target?.taskId, target?.sequence, setSelectedId, setView])
  function open(id: string) {
    listScroll.current =
      overview.current?.querySelector('.repo-task-table-wrap')?.scrollTop ?? listScroll.current
    setSelectedId(id)
    setCreating(false)
    setView('conversation')
  }
  function back() {
    setCreating(false)
    setView('list')
    requestAnimationFrame(() => {
      const list = overview.current?.querySelector('.repo-task-table-wrap')
      if (list) list.scrollTop = listScroll.current
      const row = Array.from(
        overview.current?.querySelectorAll<HTMLButtonElement>('[data-task-id]') ?? [],
      ).find((row) => row.dataset.taskId === selectedId)
      ;(row ?? overview.current)?.focus({ preventScroll: true })
    })
  }
  function create() {
    listScroll.current =
      overview.current?.querySelector('.repo-task-table-wrap')?.scrollTop ?? listScroll.current
    setDraft(draft ?? { title: '', prompt: '' })
    setCreating(true)
  }
  async function saveDraft(startNow: boolean) {
    if (!draft || busy || !draft.title.trim() || !draft.prompt.trim()) return
    if (startNow && (controller.running || status.operation)) return
    const created = await controller.create(draft)
    if (created) {
      setDraft(null)
      open(created.id)
      if (startNow) await controller.start(created.id)
    }
  }
  return (
    <section className="repo-codex" aria-label="Repository Codex tasks">
      <div className="repo-codex-main">
        {error && (
          <div role="alert" className="repo-codex-error">
            {error}{' '}
            <button type="button" onClick={() => void controller.refresh()}>
              Refresh
            </button>
          </div>
        )}
        {creating && draft ? (
          <div className="repo-codex-new">
            <button type="button" className="repo-task-back" onClick={back} disabled={busy}>
              <ArrowLeft size={14} aria-hidden /> All tasks
            </button>
            <div className="repo-codex-new-heading">
              <Terminal size={24} aria-hidden />
              <h2>{draft.summary ? draft.title : 'New task'}</h2>
              <p>{draft.summary ?? 'Describe the outcome you want.'}</p>
              <span className="repo-task-new-branch">
                <GitBranch size={12} aria-hidden />
                {status.branch ?? 'Detached HEAD'}
              </span>
            </div>
            <form
              className="repo-codex-new-form"
              onSubmit={(event) => {
                event.preventDefault()
                void saveDraft(!!draft.summary)
              }}
            >
              <label>
                Task title
                <input
                  className="repo-worktree-input"
                  autoFocus
                  required
                  maxLength={160}
                  value={draft.title}
                  placeholder="Give this task a name"
                  disabled={busy}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                />
              </label>
              {draft.summary ? (
                <details className="repo-preset-instructions">
                  <summary>Task instructions</summary>
                  <label>
                    Instructions
                    <textarea
                      className="repo-worktree-input"
                      rows={7}
                      maxLength={16000}
                      value={draft.prompt}
                      disabled={busy}
                      onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
                    />
                  </label>
                </details>
              ) : (
                <label>
                  Instructions
                  <textarea
                    className="repo-worktree-input"
                    required
                    rows={7}
                    maxLength={16000}
                    value={draft.prompt}
                    placeholder="Describe the change, ask a question, or share a problem…"
                    disabled={busy}
                    onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
                  />
                </label>
              )}
              <div className="repo-codex-new-actions">
                <button
                  type="button"
                  className={repositoryButton}
                  disabled={busy}
                  onClick={() => {
                    setDraft(null)
                    back()
                  }}
                >
                  Discard draft
                </button>
                {draft.summary && (
                  <button
                    type="button"
                    onClick={() => void saveDraft(false)}
                    className={repositoryButton}
                    disabled={busy || !draft.title.trim() || !draft.prompt.trim()}
                  >
                    Save for later
                  </button>
                )}
                <button
                  type="submit"
                  name="action"
                  value="start"
                  className="repo-codex-primary"
                  disabled={
                    busy ||
                    !draft.title.trim() ||
                    !draft.prompt.trim() ||
                    (!!draft.summary && (controller.running || !!status.operation))
                  }
                >
                  <Plus size={14} aria-hidden />
                  {busy
                    ? draft.summary
                      ? 'Starting…'
                      : 'Creating…'
                    : draft.summary
                      ? 'Start task'
                      : 'Create task'}
                </button>
              </div>
              {draft.summary && (controller.running || status.operation) && (
                <p className="repo-codex-blocker" role="status">
                  {controller.running
                    ? 'Another task is running. Save this task for later, or start it when that task finishes.'
                    : 'Finish the current Git operation before starting. You can save this task for later.'}
                </p>
              )}
            </form>
          </div>
        ) : view === 'conversation' && selected ? (
          <TaskConversation
            key={`${repositoryId}:${selected.id}`}
            task={selected}
            status={status}
            controller={controller}
            reviewChanges={reviewChanges}
            back={back}
          />
        ) : (
          <TaskOverview
            hasDraft={Boolean(draft)}
            repositoryId={repositoryId}
            tasks={tasks ?? []}
            loading={!tasks && !error}
            error={Boolean(error)}
            busy={busy}
            status={status}
            open={open}
            create={create}
            retry={() => void controller.refresh()}
            root={overview}
          />
        )}
      </div>
    </section>
  )
}
