import { AlertCircle, ArrowUp } from '@inlark/ui/icons'
import type { JiraStatus } from './contracts'
import { priorityLevel } from './model'

/** An empty, half-full or checked circle, so a status reads before its name does. */
export function StatusMark({ status, size = 14 }: { status: JiraStatus; size?: number }) {
  return (
    <svg
      viewBox="0 0 14 14"
      width={size}
      height={size}
      className="jira-mark"
      data-stage={status.stage}
      role="img"
      aria-label={status.name}
    >
      {status.stage === 'done' ? (
        <>
          <circle cx="7" cy="7" r="6.5" fill="currentColor" />
          <path d="M4.3 7.2 6.2 9l3.6-3.9" className="jira-mark-check" />
        </>
      ) : (
        <>
          <circle cx="7" cy="7" r="5.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
          {status.stage === 'active' && <path d="M7 3.5a3.5 3.5 0 0 1 0 7Z" fill="currentColor" />}
        </>
      )}
    </svg>
  )
}

/** Only priorities worth interrupting for get a mark. */
export function PriorityMark({ priority }: { priority: string | null }) {
  const level = priorityLevel(priority)
  if (!level) return null
  const Icon = level === 'urgent' ? AlertCircle : ArrowUp
  return (
    <span
      role="img"
      aria-label={`${priority} priority`}
      title={`${priority} priority`}
      className={level === 'urgent' ? 'text-danger' : 'text-star'}
    >
      <Icon size={13} strokeWidth={2} aria-hidden />
    </span>
  )
}
