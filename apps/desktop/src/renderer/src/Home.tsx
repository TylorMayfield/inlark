import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  ContextMenuTarget,
  Dropdown,
  MenuItem,
  useContextMenuTrigger,
  type ContextMenuEntry,
} from '@inlark/ui'
import { copyContextText } from './ContextMenus'
import { useDelayedPending } from './use-remote-resource'
import './loading-states.css'
import {
  ArrowUpRight,
  BadgeCheck,
  Check,
  ChevronRight,
  Coffee,
  Home as HomeIcon,
  Inbox,
  Mail,
  MoreHorizontal,
  Paperclip,
  RefreshCw,
  Reply,
  Search,
  SquarePen,
  Star,
} from '@inlark/ui/icons'
import { homeOverview, homeSender, homeTime, type HomeMessage } from './home-overview'
import './home.css'

type HomeReminder = { id: string; subject: string }

function HomeMailRow({
  message,
  reason,
  now,
  onOpen,
  menu,
}: {
  message: HomeMessage
  reason: string
  now: number
  onOpen: (id: string) => void
  menu?: ContextMenuEntry[]
}) {
  const sender = homeSender(message)
  const subject = message.subject || '(No subject)'
  const unread = !message.keywords?.$seen
  const starred = !!message.keywords?.$flagged
  const [actionError, setActionError] = useState('')
  const tone = [...sender].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 4
  const items: ContextMenuEntry[] = menu ?? [
    { label: 'Open conversation', icon: <Mail size={14} />, onSelect: () => onOpen(message.id) },
    { label: 'Copy subject', onSelect: () => copyContextText(subject) },
  ]
  async function runMenuAction(action: () => void | Promise<unknown>) {
    setActionError('')
    try {
      await action()
    } catch {
      setActionError('Could not complete that action. Try again.')
    }
  }
  return (
    <ContextMenuTarget label="Message actions" items={items}>
      <li className="home-mail-item" data-unread={unread || undefined}>
        <button
          type="button"
          className="home-mail-row"
          data-home-message
          onClick={() => onOpen(message.id)}
        >
          <span className={`home-avatar home-avatar-${tone}`} aria-hidden>
            {sender
              .split(/[\s@._-]+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((part) => part[0])
              .join('')
              .toUpperCase()}
          </span>
          <span className="home-mail-copy">
            <span className="home-mail-heading">
              <span className="home-mail-sender">{sender}</span>
              <span className={`home-reason${starred ? ' home-starred' : ''}`}>
                {starred ? (
                  <Star size={11} aria-hidden />
                ) : message.isImportant ? (
                  <BadgeCheck size={12} aria-hidden />
                ) : (
                  <span className="home-unread-dot" aria-hidden />
                )}
                {reason}
              </span>
              <time dateTime={message.receivedAt || undefined}>
                {homeTime(message.receivedAt, now)}
              </time>
            </span>
            <strong>{subject}</strong>
            <span className="home-mail-context">
              {message.accountName && (
                <span className="home-mail-account">{message.accountName}</span>
              )}
              <span className="home-mail-preview">
                {message.preview || 'Open to read this conversation.'}
              </span>
              {message.hasAttachment && <Paperclip size={12} aria-label="Has attachments" />}
            </span>
          </span>
        </button>
        {items.some((item) => !('separator' in item)) && (
          <Dropdown
            trigger={
              <button
                type="button"
                className="home-row-menu"
                aria-label={`More actions for ${subject}`}
              >
                <MoreHorizontal size={17} aria-hidden />
              </button>
            }
          >
            {items.map((item, index) =>
              'separator' in item ? (
                <div key={index} role="separator" className="my-1 h-px bg-border" />
              ) : (
                <MenuItem
                  key={item.label}
                  disabled={item.disabled}
                  danger={item.danger}
                  onClick={() => void runMenuAction(item.onSelect)}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.shortcut && <kbd>{item.shortcut}</kbd>}
                </MenuItem>
              ),
            )}
          </Dropdown>
        )}
        {actionError && (
          <div className="home-row-error" role="alert">
            <span>{actionError}</span>
            <button type="button" onClick={() => setActionError('')}>
              Dismiss
            </button>
          </div>
        )}
      </li>
    </ContextMenuTarget>
  )
}

function HomeMailSkeleton() {
  return (
    <div className="home-loading" role="status" aria-label="Loading recent inbox mail">
      <span className="sr-only">Loading recent inbox mail</span>
      <div className="loading-state-shape">
        {Array.from({ length: 4 }, (_, index) => (
          <div className="home-skeleton-row" key={index} aria-hidden>
            <span className="home-skeleton-avatar" />
            <span className="home-skeleton-copy">
              <i />
              <i />
              <i />
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function Home({
  messages,
  scope,
  unreadCount,
  loading,
  error,
  refreshing,
  reminders = [],
  onOpen,
  onInbox,
  onRefresh,
  onSearch,
  onCompose,
  onReminder,
  messageMenu,
}: {
  messages: HomeMessage[]
  scope: string
  unreadCount?: number
  loading: boolean
  error?: string
  refreshing?: boolean
  reminders?: HomeReminder[]
  onOpen: (id: string) => void
  onInbox: () => void
  onRefresh: () => void
  onSearch: () => void
  onCompose?: () => void
  onReminder?: (id: string) => void
  messageMenu?: (message: HomeMessage) => ContextMenuEntry[]
}) {
  const [now, setNow] = useState(Date.now)
  const mailList = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const overview = homeOverview(messages, now)
  const hour = new Date(now).getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const pending = loading && !messages.length
  const showRefresh = useDelayedPending(!!refreshing, scope)
  const unavailable = !!error && !messages.length
  const contextMenu = useContextMenuTrigger(
    [
      { label: 'Open inbox', icon: <Inbox size={14} />, onSelect: onInbox },
      { label: 'Search mail', icon: <Search size={14} />, onSelect: onSearch },
      {
        label: 'Refresh Home',
        icon: <RefreshCw size={14} />,
        disabled: loading || refreshing,
        onSelect: onRefresh,
      },
      ...(onCompose
        ? [{ label: 'Compose message', icon: <SquarePen size={14} />, onSelect: onCompose }]
        : []),
    ],
    'Home actions',
  )
  function navigateMail(event: KeyboardEvent<HTMLUListElement>) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return
    const key = event.key.toLowerCase()
    if (!['j', 'k', 'arrowdown', 'arrowup'].includes(key)) return
    const rows = Array.from(
      mailList.current?.querySelectorAll<HTMLButtonElement>('[data-home-message]') ?? [],
    )
    const index = rows.indexOf(document.activeElement as HTMLButtonElement)
    if (index < 0) return
    event.preventDefault()
    event.stopPropagation()
    rows[
      Math.max(0, Math.min(rows.length - 1, index + (key === 'j' || key === 'arrowdown' ? 1 : -1)))
    ].focus()
  }
  const suggestions = [
    ...(overview.olderUnread
      ? [
          {
            icon: Reply,
            title: 'Worth a second look',
            text: `${homeSender(overview.olderUnread)}’s message from ${homeTime(overview.olderUnread.receivedAt, now)} is still unread.`,
            action: 'Revisit message',
            open: () => onOpen(overview.olderUnread!.id),
          },
        ]
      : []),
    ...(overview.newsletters.length
      ? [
          {
            icon: Coffee,
            title: 'Your reading list',
            text: `${overview.newsletters.length} unread newsletter${overview.newsletters.length === 1 ? '' : 's'} in recent mail. Ready when you have a moment.`,
            action: 'Read latest',
            open: () => onOpen(overview.newsletters[0].id),
          },
        ]
      : []),
    ...(overview.marked.length
      ? [
          {
            icon: Star,
            title: 'Keep a conversation moving',
            text: `${overview.marked.length} recent conversation${overview.marked.length === 1 ? ' is' : 's are'} marked important or starred.`,
            action: 'Open conversation',
            open: () => onOpen(overview.highlights[0].message.id),
          },
        ]
      : []),
    ...(overview.attachments.length
      ? [
          {
            icon: Paperclip,
            title: 'Your files, close at hand',
            text: `${overview.attachments.length} recent conversation${overview.attachments.length === 1 ? ' has' : 's have'} attachments. Start with the latest.`,
            action: 'View latest email',
            open: () => onOpen(overview.attachments[0].id),
          },
        ]
      : []),
  ].slice(0, 3)
  return (
    <section {...contextMenu} className="home-view" aria-label="Home">
      <header className="home-toolbar">
        <span className="home-location notch-tab">
          <HomeIcon size={15} aria-hidden />
          <span>Home</span>
        </span>
        <div className="home-tools">
          <span className="home-scope" title={scope}>
            <span aria-hidden />
            {scope}
          </span>
          <span className="home-tool-divider" aria-hidden />
          <button type="button" className="home-search" aria-label="Search mail" onClick={onSearch}>
            <Search size={15} aria-hidden />
            <span>Search mail</span>
          </button>
          <button
            type="button"
            className="home-refresh"
            aria-label="Refresh Home"
            title={refreshing ? 'Refreshing mail…' : 'Refresh Home'}
            disabled={refreshing || loading}
            onClick={onRefresh}
          >
            <RefreshCw
              size={15}
              className={showRefresh ? 'home-refreshing' : undefined}
              aria-hidden
            />
          </button>
        </div>
      </header>
      <div className="home-scroll">
        <div className="home-content">
          <div className="home-intro">
            <div>
              <p className="home-eyebrow">
                {new Date(now).toLocaleDateString([], {
                  weekday: 'long',
                  month: 'long',
                  day: 'numeric',
                })}
              </p>
              <h1>{greeting}.</h1>
              <p>Your inbox, with a little more perspective.</p>
            </div>
            <button type="button" className="home-inbox-button" onClick={onInbox}>
              Open inbox <ArrowUpRight size={15} aria-hidden />
            </button>
          </div>
          {error && (
            <div className="home-error" role="alert">
              <span>{error}</span>
              <button type="button" onClick={onRefresh} disabled={loading || refreshing}>
                Try again <RefreshCw size={12} aria-hidden />
              </button>
            </div>
          )}
          <div className="home-stats" aria-label="Inbox overview" aria-busy={pending}>
            <button type="button" onClick={onInbox} className="home-stat">
              <Inbox size={17} aria-hidden />
              <span className="home-stat-copy">
                <span className="home-stat-value">
                  <strong>{unreadCount === undefined ? '—' : unreadCount.toLocaleString()}</strong>
                  <span>Unread</span>
                </span>
                <small>In your inbox</small>
              </span>
              <ChevronRight size={13} className="home-stat-arrow" aria-hidden />
            </button>
            <div className="home-stat">
              <Star size={17} aria-hidden />
              <span className="home-stat-copy">
                <span className="home-stat-value">
                  <strong>
                    {pending || unavailable ? '—' : overview.marked.length.toLocaleString()}
                  </strong>
                  <span>Important & starred</span>
                </span>
                <small>In recent mail</small>
              </span>
            </div>
            <div className="home-stat">
              <Paperclip size={17} aria-hidden />
              <span className="home-stat-copy">
                <span className="home-stat-value">
                  <strong>
                    {pending || unavailable ? '—' : overview.attachments.length.toLocaleString()}
                  </strong>
                  <span>With attachments</span>
                </span>
                <small>In recent mail</small>
              </span>
            </div>
          </div>
          <div className="home-columns">
            <div className="home-main">
              <section aria-labelledby="home-important-heading">
                <div className="home-section-heading">
                  <div>
                    <h2 id="home-important-heading">
                      For your attention
                      {!pending && !unavailable && (
                        <span className="home-section-count">{overview.highlights.length}</span>
                      )}
                    </h2>
                    <p>Important, starred, and unread conversations.</p>
                  </div>
                </div>
                <div className="home-mail-card" aria-busy={pending}>
                  {pending ? (
                    <HomeMailSkeleton />
                  ) : unavailable ? (
                    <div className="home-empty">
                      <Mail size={23} aria-hidden />
                      <h3>Your mail will be here.</h3>
                      <p>Refresh to reconnect with your inbox.</p>
                      <button type="button" onClick={onRefresh}>
                        Try again <RefreshCw size={13} aria-hidden />
                      </button>
                    </div>
                  ) : overview.highlights.length ? (
                    <ul ref={mailList} onKeyDown={navigateMail}>
                      {overview.highlights.map(({ message, reason }) => (
                        <HomeMailRow
                          key={message.id}
                          message={message}
                          reason={reason}
                          now={now}
                          onOpen={onOpen}
                          menu={messageMenu?.(message)}
                        />
                      ))}
                    </ul>
                  ) : (
                    <div className="home-empty">
                      <Check size={24} aria-hidden />
                      <h3>You have some breathing room.</h3>
                      <p>No important, starred, or unread personal mail in this overview.</p>
                      <button type="button" onClick={onInbox}>
                        Browse inbox <ArrowUpRight size={13} aria-hidden />
                      </button>
                    </div>
                  )}
                </div>
              </section>
              {!!reminders.length && onReminder && (
                <section className="home-reminders" aria-labelledby="home-reminder-heading">
                  <div className="home-section-heading">
                    <h2 id="home-reminder-heading">
                      Follow-ups due <span className="home-section-count">{reminders.length}</span>
                    </h2>
                  </div>
                  <ul>
                    {reminders.slice(0, 3).map((item) => (
                      <li key={item.id}>
                        <button type="button" onClick={() => onReminder(item.id)}>
                          <Reply size={15} aria-hidden />
                          <span>{item.subject || '(No subject)'}</span>
                          <ChevronRight size={14} aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
            <aside className="home-insights" aria-labelledby="home-insights-heading">
              <div className="home-section-heading">
                <div>
                  <h2 id="home-insights-heading">Insights</h2>
                  <p>A few useful places to start.</p>
                </div>
              </div>
              {pending ? (
                <div className="home-insights-loading loading-state-shape" aria-hidden>
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
              ) : suggestions.length ? (
                suggestions.map((suggestion) => (
                  <article className="home-insight" key={suggestion.title}>
                    <suggestion.icon className="home-insight-icon" size={17} aria-hidden />
                    <h3>{suggestion.title}</h3>
                    <p>{suggestion.text}</p>
                    <button type="button" onClick={suggestion.open}>
                      {suggestion.action} <ArrowUpRight size={13} aria-hidden />
                    </button>
                  </article>
                ))
              ) : (
                <article className="home-insight">
                  <Coffee className="home-insight-icon" size={18} aria-hidden />
                  <h3>{unavailable ? 'A fresh perspective, shortly.' : 'Room to focus.'}</h3>
                  <p>
                    {unavailable
                      ? 'Your insights will return with your inbox.'
                      : 'Useful suggestions will appear here as new mail arrives.'}
                  </p>
                  <button type="button" onClick={onInbox}>
                    Go to inbox <ArrowUpRight size={13} aria-hidden />
                  </button>
                </article>
              )}
              {onCompose && (
                <button type="button" className="home-compose" onClick={onCompose}>
                  <SquarePen size={16} aria-hidden />
                  <span>New message</span>
                  <ChevronRight size={13} aria-hidden />
                </button>
              )}
            </aside>
          </div>
          <footer className="home-footer">
            <span>
              {pending
                ? 'Loading recent inbox mail…'
                : `Highlights from ${overview.recent.length} recent inbox conversation${overview.recent.length === 1 ? '' : 's'}`}
            </span>
            <span className="home-keyboard-hint">
              <kbd>Tab</kbd> to focus <span aria-hidden>·</span> <kbd>↵</kbd> to open
            </span>
          </footer>
        </div>
      </div>
    </section>
  )
}
