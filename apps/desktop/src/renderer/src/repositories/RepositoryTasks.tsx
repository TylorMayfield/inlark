import type { LocalRepositoryStatus, RepositoryTaskDraft } from '@inlark/core'
import { Check, FileText, GitBranch, LoaderCircle, Plus, Search, Terminal } from '@inlark/ui/icons'
import { useState } from 'react'
import type { useRepositoryTasks } from './useRepositoryTasks'
import { repositoryButton } from './presentation'
import { useRepositoryPreference, stringPreference } from './useRepositoryPreference'
import { taskStateLabel } from './task-model'
import { TaskConversation } from './TaskConversation'
import './repository-tasks.css'

export function RepositoryTasks({
  controller,
  status,
  draft,
  setDraft,
  reviewChanges,
  repositoryId,
}: {
  controller: ReturnType<typeof useRepositoryTasks>
  status: LocalRepositoryStatus
  draft: RepositoryTaskDraft | null
  setDraft: (draft: RepositoryTaskDraft | null) => void
  reviewChanges: () => void
  repositoryId: string
}) {
  const { tasks, busy, error } = controller
  const [selectedId, setSelectedId] = useRepositoryPreference(
    repositoryId,
    'active-task',
    '',
    stringPreference,
  )
  const [query, setQuery] = useState('')
  const selected = tasks?.find((t) => t.id === selectedId) ?? tasks?.[0]
  const visible = tasks?.filter((t) =>
    `${t.title} ${t.prompt}`.toLowerCase().includes(query.toLowerCase()),
  )
  return (
    <section className="repo-codex" aria-label="Repository Codex tasks">
      <aside className="repo-codex-sidebar" aria-label="Tasks">
        <header>
          <h2>
            Codex tasks <span>{tasks?.length ?? 0}</span>
          </h2>
          <button
            type="button"
            className="repo-codex-icon-button"
            aria-label="New task"
            title="New task"
            disabled={busy}
            onClick={() => setDraft({ title: '', prompt: '' })}
          >
            <Plus size={16} aria-hidden />
          </button>
        </header>
        <label className="repo-codex-search">
          <Search size={14} aria-hidden />
          <input
            aria-label="Search tasks"
            placeholder="Find a task…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <nav className="repo-codex-task-list" aria-label="Saved tasks">
          {!tasks && (
            <p className="repo-codex-list-note" role="status">
              Loading tasks…
            </p>
          )}
          {tasks?.length === 0 && (
            <p className="repo-codex-list-note">Your conversations will appear here.</p>
          )}
          {!!tasks?.length && !visible?.length && (
            <p className="repo-codex-list-note">No matching tasks.</p>
          )}
          {visible?.map((task) => (
            <button
              type="button"
              key={task.id}
              className="repo-codex-task-item"
              aria-current={!draft && selected?.id === task.id ? 'true' : undefined}
              onClick={() => {
                setSelectedId(task.id)
                setDraft(null)
              }}
            >
              <span className="repo-codex-task-symbol" data-state={task.state}>
                {task.state === 'running' ? (
                  <LoaderCircle size={15} className="repo-codex-spinner" aria-hidden />
                ) : task.state === 'completed' ? (
                  <Check size={15} aria-hidden />
                ) : (
                  <Terminal size={15} aria-hidden />
                )}
              </span>
              <span className="repo-codex-task-copy">
                <strong>{task.title}</strong>
                <span>
                  {taskStateLabel(task.state)}
                  <time>
                    {new Date(task.createdAt).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </time>
                </span>
              </span>
            </button>
          ))}
        </nav>
        <footer>
          <GitBranch size={13} aria-hidden />
          <span title={status.branch ?? ''}>{status.branch ?? 'Detached HEAD'}</span>
        </footer>
      </aside>
      <div className="repo-codex-main">
        {error && (
          <div role="alert" className="repo-codex-error">
            {error}{' '}
            <button type="button" onClick={() => void controller.refresh()}>
              Refresh
            </button>
          </div>
        )}
        {draft ? (
          <div className="repo-codex-new">
            <div className="repo-codex-new-heading">
              <Terminal size={24} aria-hidden />
              <h2>What are we working on?</h2>
              <p>A focused task. A conversation you can come back to.</p>
            </div>
            <form
              className="repo-codex-new-form"
              onSubmit={async (e) => {
                e.preventDefault()
                const created = await controller.create(draft)
                if (created) {
                  setSelectedId(created.id)
                  setDraft(null)
                }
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
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
              </label>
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
                  onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
                />
              </label>
              <div className="repo-codex-new-actions">
                <button
                  type="button"
                  className={repositoryButton}
                  disabled={busy}
                  onClick={() => setDraft(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="repo-codex-primary"
                  disabled={busy || !draft.title.trim() || !draft.prompt.trim()}
                >
                  <Plus size={14} aria-hidden />
                  {busy ? 'Creating…' : 'Create task'}
                </button>
              </div>
            </form>
          </div>
        ) : selected ? (
          <TaskConversation
            key={`${repositoryId}:${selected.id}`}
            task={selected}
            status={status}
            controller={controller}
            reviewChanges={reviewChanges}
          />
        ) : (
          <div className="repo-codex-empty">
            <Terminal size={30} aria-hidden />
            <h2>Work through it with Codex</h2>
            <p>Start a task, follow the work as it happens, and shape the result together.</p>
            <button
              type="button"
              className="repo-codex-primary"
              onClick={() => setDraft({ title: '', prompt: '' })}
            >
              <Plus size={14} aria-hidden />
              New task
            </button>
            <div>
              <FileText size={14} aria-hidden />
              Conversations and activity are saved with your tasks.
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
