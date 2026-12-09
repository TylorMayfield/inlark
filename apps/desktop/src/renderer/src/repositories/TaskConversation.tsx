import type { LocalRepositoryStatus, RepositoryTask, RepositoryTaskEntry } from '@inlark/core'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronRight,
  FileText,
  GitBranch,
  LoaderCircle,
  Play,
  Paperclip,
  Terminal,
  UserRound,
} from '@inlark/ui/icons'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { taskBlocker, taskEntries, taskStateLabel } from './task-model'
import { useRepositoryPreference } from './useRepositoryPreference'
import type { useRepositoryTasks } from './useRepositoryTasks'
import { repositoryButton } from './presentation'
import { TaskImages } from './TaskImages'
import { useTaskImages } from './useTaskImages'
import { taskImageAccept, taskImageCount, taskImageMessageText } from './task-images'
import { TaskText } from './TaskText'
function agentName(task: RepositoryTask) {
  if (task.agent === 'claude') return 'Claude'
  return task.agent || task.sessionId ? 'Codex' : 'Assistant'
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
        <details key={entry.id} className="repo-codex-activity">
          <summary>
            <ChevronRight className="repo-codex-disclosure" size={12} aria-hidden />
            {entry.state === 'in_progress' ? (
              <LoaderCircle className="repo-codex-spinner" size={13} aria-hidden />
            ) : entry.state === 'failed' || entry.state === 'interrupted' ? (
              <span aria-label={entry.state === 'interrupted' ? 'Stopped' : 'Failed'}>!</span>
            ) : (
              <Check size={13} aria-hidden />
            )}
            <span title={entry.text}>{entry.text}</span>
            <small>
              {entry.state === 'in_progress'
                ? 'Running'
                : entry.state === 'failed'
                  ? 'Failed'
                  : entry.state === 'interrupted'
                    ? 'Stopped'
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
  back,
  focusOnOpen = true,
}: {
  task: RepositoryTask
  status: LocalRepositoryStatus
  controller: ReturnType<typeof useRepositoryTasks>
  reviewChanges: () => void
  back?: () => void
  /** Lists that preview conversations keep focus on their own row. */
  focusOnOpen?: boolean
}) {
  const [reply, setReply] = useRepositoryPreference(
    task.repositoryId,
    `task-reply:${task.id}`,
    '',
    (v): v is string => typeof v === 'string' && v.length <= 16000,
  )
  const [showActivity, setShowActivity] = useRepositoryPreference(
    task.repositoryId,
    'show-task-activity',
    true,
    (value): value is boolean => typeof value === 'boolean',
  )
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focusOnOpen) heading.current?.focus({ preventScroll: true })
  }, [task.id, focusOnOpen])
  const [away, setAway] = useState(false)
  const assistantName = agentName(task)
  const attachments = useTaskImages(task)
  const picker = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const feed = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const textarea = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const field = textarea.current
    if (!field) return
    const observer = new ResizeObserver(() => {
      field.style.height = '0px'
      field.style.height = `${field.scrollHeight}px`
    })
    observer.observe(field)
    return () => observer.disconnect()
  }, [task.id, task.state])
  useLayoutEffect(() => {
    const field = textarea.current
    if (!field) return
    field.style.height = '0px'
    field.style.height = `${field.scrollHeight}px`
  }, [reply, task.id, task.state])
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
    .map((e) => `${e.id}:${e.text.length}:${e.detail?.length}:${e.state}:${e.images?.length}`)
    .join('|')
  useEffect(() => {
    if (stick.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [revision, working, showActivity])
  async function submit() {
    if (
      (!reply.trim() && !attachments.images.length) ||
      attachments.adding ||
      controller.busy ||
      blocker
    )
      return
    const submitted = reply
    const images = attachments.images
    if (await controller.reply(task.id, submitted, images)) {
      // Preserve anything typed while the request was in flight.
      setReply((current) => (current === submitted ? '' : current))
      attachments.sent(images)
      stick.current = true
      setAway(false)
      textarea.current?.focus()
    }
  }
  return (
    <div className="repo-codex-conversation">
      <header className="repo-codex-conversation-header">
        <div>
          {back && (
            <button
              type="button"
              className="repo-task-back"
              onClick={back}
              disabled={controller.busy || attachments.adding}
            >
              <ArrowLeft size={14} aria-hidden /> Plan
            </button>
          )}
          <h2 ref={heading} tabIndex={-1}>
            {task.title}
          </h2>
          <span className="repo-codex-conversation-meta">
            <GitBranch size={12} aria-hidden />
            <span>{task.branch ?? 'Detached HEAD'}</span>
            <span className="repo-codex-state" data-state={task.state}>
              {working && <LoaderCircle size={11} className="repo-codex-spinner" aria-hidden />}
              {taskStateLabel(task.state)}
            </span>
          </span>
        </div>
        <div className="repo-task-conversation-actions">
          <button
            type="button"
            className="repo-task-activity-toggle"
            aria-pressed={showActivity}
            onClick={() => setShowActivity((current) => !current)}
          >
            <Terminal size={13} aria-hidden /> Activity
          </button>
          <button type="button" className={repositoryButton} onClick={reviewChanges}>
            <FileText size={13} aria-hidden /> View changes
          </button>
        </div>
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
                showActivity ? (
                  <Activity key={group[0]!.id} entries={group} />
                ) : null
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
                          : assistantName}
                    </strong>
                    <time dateTime={new Date(group.createdAt).toISOString()}>
                      {new Date(group.createdAt).toLocaleTimeString(undefined, {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </time>
                    {group.state === 'queued' && <small>Queued for next turn</small>}
                  </header>
                  {group.role === 'user' &&
                  group.text === task.prompt &&
                  group.text.length > 1200 ? (
                    <details className="repo-preset-message">
                      <summary>Task instructions</summary>
                      <TaskText text={taskImageMessageText(group.text, group.images ?? [])} />
                    </details>
                  ) : (
                    <TaskText text={taskImageMessageText(group.text, group.images ?? [])} />
                  )}
                  <TaskImages
                    images={group.images ?? []}
                    repositoryId={task.repositoryId}
                    taskId={task.id}
                  />
                </article>
              ),
            )}
            {working && (
              <div className="repo-codex-working" role="status">
                <LoaderCircle size={13} className="repo-codex-spinner" aria-hidden />
                {assistantName} is working<span>You can leave and come back.</span>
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
      <div
        className="repo-codex-compose-area"
        data-dragging={dragging || undefined}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault()
            setDragging(true)
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(event) => {
          setDragging(false)
          if (!event.dataTransfer.files.length) return
          event.preventDefault()
          if (!controller.busy) void attachments.add(Array.from(event.dataTransfer.files))
        }}
        onPaste={(event) => {
          const images = Array.from(event.clipboardData.files).filter((file) =>
            file.type.startsWith('image/'),
          )
          if (images.length) {
            event.preventDefault()
            if (!controller.busy) void attachments.add(images)
          }
        }}
      >
        {working && <p className="repo-codex-delivery-hint">Delivered after the current turn</p>}
        {blocker && (
          <p className="repo-codex-blocker" role="status">
            {blocker}
          </p>
        )}
        {attachments.error && (
          <p className="repo-codex-attachment-error" role="alert">
            {attachments.error}
          </p>
        )}
        <div className="repo-codex-draft-images">
          <TaskImages
            images={attachments.images}
            repositoryId={task.repositoryId}
            taskId={task.id}
            remove={attachments.remove}
          />
        </div>
        <input
          ref={picker}
          type="file"
          accept={taskImageAccept}
          multiple
          hidden
          aria-label="Choose images"
          onChange={(event) => {
            void attachments.add(Array.from(event.target.files ?? []))
            event.target.value = ''
          }}
        />
        {queued ? (
          <div className="repo-codex-start">
            <button
              type="button"
              className="repo-codex-attach"
              aria-label="Attach images"
              title="Attach images"
              disabled={
                controller.busy || attachments.adding || attachments.images.length >= taskImageCount
              }
              onClick={() => picker.current?.click()}
            >
              {attachments.adding ? (
                <LoaderCircle size={15} className="repo-codex-spinner" aria-hidden />
              ) : (
                <Paperclip size={15} aria-hidden />
              )}
            </button>
            <button
              type="button"
              className="repo-codex-primary"
              disabled={!!blocker || controller.busy || attachments.adding}
              onClick={async () => {
                const images = attachments.images
                if (await controller.start(task.id, images)) attachments.sent(images)
              }}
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
              aria-label={`Reply to ${assistantName}`}
              value={reply}
              maxLength={16000}
              rows={1}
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
              <button
                type="button"
                className="repo-codex-attach"
                aria-label="Attach images"
                title="Attach images"
                disabled={
                  controller.busy ||
                  attachments.adding ||
                  attachments.images.length >= taskImageCount
                }
                onClick={() => picker.current?.click()}
              >
                {attachments.adding ? (
                  <LoaderCircle size={15} className="repo-codex-spinner" aria-hidden />
                ) : (
                  <Paperclip size={15} aria-hidden />
                )}
              </button>
              <span>
                <kbd>⌘ / Ctrl ↵</kbd>
              </span>
              <button
                type="submit"
                className="repo-codex-send"
                disabled={
                  !!blocker ||
                  controller.busy ||
                  attachments.adding ||
                  (!reply.trim() && !attachments.images.length)
                }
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
