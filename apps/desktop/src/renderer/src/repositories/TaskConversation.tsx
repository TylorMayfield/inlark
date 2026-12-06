import type { LocalRepositoryStatus, RepositoryTask, RepositoryTaskEntry } from '@inlark/core'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  FileText,
  GitBranch,
  LoaderCircle,
  Play,
  Terminal,
  UserRound,
} from '@inlark/ui/icons'
import { Fragment, useEffect, useRef, useState } from 'react'
import { taskBlocker, taskEntries, taskStateLabel } from './task-model'
import { useRepositoryPreference } from './useRepositoryPreference'
import type { useRepositoryTasks } from './useRepositoryTasks'
import { repositoryButton } from './presentation'

function inline(text: string) {
  return text
    .split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
    .map((part, i) =>
      part.startsWith('`') ? (
        <code key={i}>{part.slice(1, -1)}</code>
      ) : part.startsWith('**') ? (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ) : (
        <Fragment key={i}>{part}</Fragment>
      ),
    )
}
/** A deliberately small, text-only renderer. Model output never becomes HTML. */
function TaskText({ text }: { text: string }) {
  return (
    <div className="repo-codex-prose">
      {text
        .split(/(```[\s\S]*?(?:```|$))/g)
        .filter(Boolean)
        .map((block, i) =>
          block.startsWith('```') ? (
            <pre key={i}>
              <code>{block.replace(/^```[^\n]*\n?/, '').replace(/```$/, '')}</code>
            </pre>
          ) : (
            <Fragment key={i}>
              {block.split(/\n\s*\n/).map((paragraph, j) =>
                /^#{1,6} /.test(paragraph) ? (
                  <h3 key={j}>{inline(paragraph.replace(/^#{1,6} /, ''))}</h3>
                ) : /^[-*] /m.test(paragraph) &&
                  paragraph.split('\n').every((line) => /^[-*] /.test(line)) ? (
                  <ul key={j}>
                    {paragraph.split('\n').map((line, k) => (
                      <li key={k}>{inline(line.slice(2))}</li>
                    ))}
                  </ul>
                ) : (
                  <p key={j}>{inline(paragraph)}</p>
                ),
              )}
            </Fragment>
          ),
        )}
    </div>
  )
}
function Activity({ entries }: { entries: RepositoryTaskEntry[] }) {
  const active = entries.some((e) => e.state === 'in_progress')
  return (
    <div className="repo-codex-activity-group">
      <div className="repo-codex-activity-label">
        <Terminal size={13} aria-hidden />
        {active
          ? 'Working through the task'
          : `${entries.length} ${entries.length === 1 ? 'step' : 'steps'}`}
      </div>
      {entries.map((entry) => (
        <details key={entry.id} className="repo-codex-activity" open={undefined}>
          <summary>
            <ChevronRight className="repo-codex-disclosure" size={12} aria-hidden />
            {entry.state === 'in_progress' ? (
              <LoaderCircle className="repo-codex-spinner" size={13} aria-hidden />
            ) : entry.state === 'failed' ? (
              <span aria-label="Failed">!</span>
            ) : (
              <Check size={13} aria-hidden />
            )}
            <span title={entry.text}>{entry.text}</span>
            <small>
              {entry.state === 'in_progress'
                ? 'Running'
                : entry.state === 'failed'
                  ? 'Failed'
                  : 'Done'}
            </small>
          </summary>
          <pre>
            {entry.text}
            {entry.detail ? `\n\n${entry.detail}` : '\nNo additional output.'}
          </pre>
        </details>
      ))}
    </div>
  )
}
export function TaskConversation({
  task,
  status,
  controller,
  reviewChanges,
}: {
  task: RepositoryTask
  status: LocalRepositoryStatus
  controller: ReturnType<typeof useRepositoryTasks>
  reviewChanges: () => void
}) {
  const [reply, setReply] = useRepositoryPreference(
    task.repositoryId,
    `task-reply:${task.id}`,
    '',
    (v): v is string => typeof v === 'string' && v.length <= 16000,
  )
  const [away, setAway] = useState(false)
  const feed = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const entries = taskEntries(task)
  const blocker = taskBlocker(task, status, controller.running)
  const queued = task.state === 'queued'
  const working = task.state === 'running'
  const groups: (RepositoryTaskEntry | RepositoryTaskEntry[])[] = []
  for (const entry of entries) {
    const last = groups.at(-1)
    if (entry.role === 'activity' && Array.isArray(last)) last.push(entry)
    else groups.push(entry.role === 'activity' ? [entry] : entry)
  }
  const revision = entries
    .map((e) => `${e.id}:${e.text.length}:${e.detail?.length}:${e.state}`)
    .join('|')
  useEffect(() => {
    if (stick.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [revision, working])
  async function submit() {
    if (!reply.trim() || controller.busy || blocker) return
    const submitted = reply
    if (await controller.reply(task.id, submitted)) {
      // Preserve anything typed while the request was in flight.
      setReply((current) => (current === submitted ? '' : current))
      stick.current = true
      setAway(false)
      textarea.current?.focus()
    }
  }
  return (
    <div className="repo-codex-conversation">
      <header className="repo-codex-conversation-header">
        <div>
          <h2>{task.title}</h2>
          <span className="repo-codex-conversation-meta">
            <GitBranch size={12} aria-hidden />
            <span>{task.branch ?? 'Detached HEAD'}</span>
            <span className="repo-codex-state" data-state={task.state}>
              {working && <LoaderCircle size={11} className="repo-codex-spinner" aria-hidden />}
              {taskStateLabel(task.state)}
            </span>
          </span>
        </div>
        <button type="button" className={repositoryButton} onClick={reviewChanges}>
          <FileText size={13} aria-hidden />
          View changes
        </button>
      </header>
      <div className="repo-codex-feed-wrap">
        <div
          ref={feed}
          role="log"
          aria-label="Task conversation and activity"
          aria-live="off"
          className="repo-codex-feed"
          tabIndex={0}
          onScroll={() => {
            const node = feed.current
            if (node) {
              stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < 60
              setAway(!stick.current)
            }
          }}
        >
          <div className="repo-codex-feed-inner">
            {groups.map((group) =>
              Array.isArray(group) ? (
                <Activity key={group[0]!.id} entries={group} />
              ) : (
                <article key={group.id} className={`repo-codex-message is-${group.role}`}>
                  <header>
                    <span className="repo-codex-avatar">
                      {group.role === 'user' ? (
                        <UserRound size={13} aria-hidden />
                      ) : (
                        <Terminal size={13} aria-hidden />
                      )}
                    </span>
                    <strong>
                      {group.role === 'user'
                        ? 'You'
                        : group.role === 'system'
                          ? 'Task update'
                          : 'Codex'}
                    </strong>
                    <time dateTime={new Date(group.createdAt).toISOString()}>
                      {new Date(group.createdAt).toLocaleTimeString(undefined, {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </time>
                    {group.state === 'queued' && <small>Queued for next turn</small>}
                  </header>
                  <TaskText text={group.text} />
                </article>
              ),
            )}
            {working && (
              <div className="repo-codex-working" role="status">
                <LoaderCircle size={13} className="repo-codex-spinner" aria-hidden />
                Codex is working<span>You can leave and come back.</span>
              </div>
            )}
            {queued && (
              <div className="repo-codex-ready">
                <Terminal size={18} aria-hidden />
                <div>
                  <strong>Ready when you are</strong>
                  <p>Run this task to start the conversation.</p>
                </div>
              </div>
            )}
          </div>
        </div>
        {away && (
          <button
            className="repo-codex-jump"
            type="button"
            onClick={() => {
              if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
              stick.current = true
              setAway(false)
            }}
          >
            <ArrowDown size={12} aria-hidden />
            Latest activity
          </button>
        )}
      </div>
      <div className="repo-codex-compose-area">
        {blocker && (
          <p className="repo-codex-blocker" role="status">
            {blocker}
          </p>
        )}
        {queued ? (
          <div className="repo-codex-start">
            <span>Codex will work in this local checkout.</span>
            <button
              type="button"
              className="repo-codex-primary"
              disabled={!!blocker || controller.busy}
              onClick={() => void controller.start(task.id)}
            >
              <Play size={12} aria-hidden />
              {controller.busy ? 'Starting…' : 'Run task'}
            </button>
          </div>
        ) : (
          <form
            className="repo-codex-composer"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <textarea
              ref={textarea}
              aria-label="Reply to Codex"
              value={reply}
              maxLength={16000}
              rows={3}
              placeholder={
                working
                  ? 'Add context or a follow-up for the next turn…'
                  : 'Reply, ask a question, or suggest a change…'
              }
              onChange={(e) => setReply(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  void submit()
                }
              }}
            />
            <footer>
              <span>
                {working ? 'Delivered after the current turn' : 'Continue this conversation'}
                <kbd>⌘ / Ctrl ↵</kbd>
              </span>
              <button
                type="submit"
                className="repo-codex-send"
                disabled={!!blocker || controller.busy || !reply.trim()}
                aria-label={working ? 'Queue follow-up' : 'Send reply'}
                title={working ? 'Queue follow-up' : 'Send reply'}
              >
                {controller.busy ? (
                  <LoaderCircle size={15} className="repo-codex-spinner" aria-hidden />
                ) : (
                  <ArrowUp size={15} aria-hidden />
                )}
              </button>
            </footer>
          </form>
        )}
      </div>
    </div>
  )
}
