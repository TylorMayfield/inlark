import type { ReactNode } from 'react'
import './loading-states.css'

/** Reserve the content's shape immediately; fast requests never show a loading flash. */
export function LoadingState({
  label,
  children,
  className = '',
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`loading-state ${className}`} role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="loading-state-shape" aria-hidden="true">
        {children}
      </div>
    </div>
  )
}

export function MailListLoading({
  label = 'Loading messages',
  conversations = false,
}: {
  label?: string
  conversations?: boolean
}) {
  return (
    <LoadingState
      label={label}
      className={`mail-list-loading ${conversations ? 'conversation-list-loading' : ''}`}
    >
      <div className="loading-list-heading">
        <i className="loading-line" />
      </div>
      {Array.from({ length: 9 }, (_, index) => (
        <div className="loading-mail-row" key={index}>
          <i className="loading-avatar" />
          <i className="loading-line loading-sender" />
          <div className="loading-mail-copy">
            <i className="loading-line" style={{ width: `${34 + ((index * 13) % 30)}%` }} />
            <i className="loading-line" style={{ width: `${62 + ((index * 7) % 28)}%` }} />
          </div>
          <i className="loading-line loading-date" />
        </div>
      ))}
    </LoadingState>
  )
}

export function MessageBodyLoading() {
  return (
    <LoadingState label="Loading message" className="message-body-loading">
      {[32, 92, 86, 72, 0, 89, 65].map((width, index) => (
        <i key={index} className="loading-line" style={{ width: `${width}%` }} />
      ))}
    </LoadingState>
  )
}

export function MessageLoading({ subject, sender }: { subject?: string | null; sender?: string }) {
  return (
    <div className="message-loading">
      {subject != null ? (
        <h2 className="mb-4 break-words text-2xl font-semibold tracking-tight">
          {subject || '(No subject)'}
        </h2>
      ) : (
        <LoadingState label="Opening conversation" className="loading-subject">
          <i className="loading-line" />
        </LoadingState>
      )}
      <div className="loading-message-sender">
        {sender ? (
          <p className="text-sm text-muted">{sender}</p>
        ) : (
          <LoadingState label="Loading sender">
            <i className="loading-line" />
          </LoadingState>
        )}
      </div>
      <MessageBodyLoading />
    </div>
  )
}

/** The same shell is used for bundle loading, account restoration, and cache hydration. */
export function WorkspaceLoading() {
  return (
    <main className="workspace-loading" aria-label="Opening inlark">
      <LoadingState label="Opening your inbox" className="loading-sidebar">
        <div className="loading-brand">inlark</div>
        <i className="loading-compose" />
        {[64, 80, 56, 72, 50, 65].map((width, index) => (
          <i className="loading-line" key={index} style={{ width: `${width}%` }} />
        ))}
      </LoadingState>
      <section className="loading-workspace-content">
        <LoadingState label="Loading mailbox" className="loading-toolbar">
          <i className="loading-line" />
        </LoadingState>
        <MailListLoading />
      </section>
      <div className="loading-footer" aria-hidden="true" />
    </main>
  )
}
