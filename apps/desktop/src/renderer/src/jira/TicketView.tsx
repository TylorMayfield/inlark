import { Avatar, Button, Dropdown, IconButton, MenuItem, Notice } from '@inlark/ui'
import {
  ArrowLeft,
  ChevronDown,
  ExternalLink,
  Eye,
  LockKeyhole,
  Package,
  UserRound,
} from '@inlark/ui/icons'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { LoadingState } from '../LoadingStates'
import { longDate, shortDate } from '../mail-date'
import type { JiraAccount, JiraPerson, JiraTicket, JiraTicketDetail } from './contracts'
import { JiraBranches } from './JiraBranches'
import { JiraDocument, hasContent } from './JiraDocument'
import { JiraAttachments, JiraMedia, JiraPictures } from './JiraPictures'
import { JiraLabels, JiraLinks } from './JiraRelations'
import { dueLabel, jiraError, linkedTicket } from './model'
import { useBranches, useComments, useTicket, useTransitions } from './queries'
import { commentDraft, useJira } from './runtime'
import { PriorityMark, StatusMark } from './StatusMark'

const colors = ['#a69aef', '#76bc9a', '#d4b36e', '#6fb1d8', '#d58fb8', '#dc9a76']
const colorOf = (id: string) =>
  colors[
    [...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7) % colors.length
  ]

const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl '

const drawMedia: ComponentProps<typeof JiraDocument>['media'] = (attrs, place) => (
  <JiraMedia attrs={attrs} {...place} />
)

export function TicketView({
  ticketKey,
  preview,
  account,
  close,
}: {
  ticketKey: string
  /** What the list already knows, shown while the rest loads. */
  preview?: JiraTicket
  account: JiraAccount
  close: () => void
}) {
  const { services, see, select, setPlace, changed } = useJira()
  const { data: detail, error, refetch } = useTicket(ticketKey)
  const ticket = detail ?? preview
  const transitions = useTransitions(ticketKey)
  const branches = useBranches(ticket?.id)
  const waited = useWaited(ticketKey, 900)
  const [problem, setProblem] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const change = useMutation(
    {
      mutationFn: (run: () => Promise<JiraTicket>) => run(),
      onMutate: () => setProblem(''),
      onSuccess: changed,
      onError: (cause) => {
        const failure = jiraError(cause)
        setProblem(failure.message)
        if (failure.kind === 'unconfirmed') void refetch()
        void transitions.refetch()
      },
    },
    useJira().client,
  )
  useEffect(() => {
    if (detail) see(account, detail)
  }, [account, detail, see])

  const openUrl = (url: string) => {
    const key = linkedTicket(url, account.site)
    if (key) select(key)
    else
      void services
        .open(url)
        .catch((cause: unknown) =>
          setProblem(typeof cause === 'string' ? cause : 'Could not open this in your browser.'),
        )
  }
  const watching = ticket?.watching ?? false
  const failure = error && jiraError(error)
  return (
    <article className="jira-ticket" aria-label={`Ticket ${ticketKey}`}>
      <header className="jira-ticket-bar">
        <IconButton label="Close ticket (Esc)" className="jira-back" onClick={close}>
          <ArrowLeft size={16} aria-hidden />
        </IconButton>
        <span className="jira-key">{ticketKey}</span>
        {ticket && <span className="truncate text-faint">{ticket.project}</span>}
        <span className="flex-1" />
        {ticket && (
          <>
            <IconButton
              label={watching ? 'Stop watching (W)' : 'Watch (W)'}
              aria-pressed={watching}
              data-jira-action="watch"
              className="jira-watch"
              disabled={change.isPending}
              onClick={() => change.mutate(() => services.watch(ticket.key, !watching))}
            >
              <Eye size={16} aria-hidden />
            </IconButton>
            <IconButton
              label="Open in browser (O)"
              data-jira-action="open"
              onClick={() => openUrlInBrowser(ticket.url)}
            >
              <ExternalLink size={15} aria-hidden />
            </IconButton>
          </>
        )}
      </header>
      <div ref={scroller} className="jira-ticket-body" tabIndex={-1}>
        {failure && !detail ? (
          <Notice
            layout="page"
            title="This ticket couldn’t be opened."
            action={{ label: 'Try again', run: () => void refetch() }}
          >
            {failure.message}
          </Notice>
        ) : (
          ticket && (
            <JiraPictures
              attachments={detail?.attachments}
              openFile={(file) =>
                openUrlInBrowser(`https://${account.site}/rest/api/3/attachment/content/${file.id}`)
              }
              openTicket={() => openUrlInBrowser(ticket.url)}
            >
              <h2 className="jira-title">{ticket.summary}</h2>
              <div className="jira-facts">
                <StatusMenu
                  ticket={ticket}
                  busy={change.isPending}
                  transitions={transitions.data}
                  failed={!!transitions.error}
                  retry={() => void transitions.refetch()}
                  move={(id, resolution) =>
                    change.mutate(() => services.transition(ticket.key, id, resolution))
                  }
                  browser={() => openUrlInBrowser(ticket.url)}
                />
                <Assignee
                  person={ticket.assignee}
                  busy={change.isPending}
                  take={() => change.mutate(() => services.assignToMe(ticket.key))}
                />
                {ticket.priority && (
                  <span className="jira-fact">
                    <PriorityMark priority={ticket.priority} /> {ticket.priority} priority
                  </span>
                )}
                <Due ticket={ticket} />
                {ticket.releases.map(({ name, released }) => (
                  <button
                    key={name}
                    type="button"
                    className="jira-fact jira-text-button"
                    title={`See everything in ${name}`}
                    onClick={() => {
                      setPlace(account, { kind: 'release', id: name, name })
                      select(ticket.key)
                    }}
                  >
                    <Package size={14} aria-hidden />
                    <span className="jira-release truncate">{name}</span>
                    {released && <span className="text-faint">released</span>}
                  </button>
                ))}
              </div>
              {problem && (
                <Notice className="mt-4" onDismiss={() => setProblem('')}>
                  {problem}
                </Notice>
              )}
              {/* Branches sit above the text, so it waits a moment rather than being pushed down. */}
              {detail && (!branches.isPending || waited) ? (
                <Details detail={detail} open={openUrl} browse={openUrlInBrowser} />
              ) : (
                <LoadingState label="Loading ticket" className="jira-loading">
                  {[88, 94, 72, 0, 81, 46].map((width, index) => (
                    <i key={index} className="loading-line" style={{ width: `${width}%` }} />
                  ))}
                </LoadingState>
              )}
              <Conversation
                ticket={ticket}
                account={account}
                open={openUrl}
                posted={() => void refetch()}
              />
            </JiraPictures>
          )
        )}
      </div>
    </article>
  )

  /** The ticket's own link must leave the app, unlike links to tickets inside its text. */
  function openUrlInBrowser(url: string) {
    void services.open(url).catch(() => setProblem('Could not open this in your browser.'))
  }
}

/** Whether this long has passed since `key` was opened. */
function useWaited(key: string, delay: number) {
  const [done, setDone] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setDone(key), delay)
    return () => clearTimeout(timer)
  }, [key, delay])
  return done === key
}

function StatusMenu({
  ticket,
  busy,
  transitions,
  failed,
  retry,
  move,
  browser,
}: {
  ticket: JiraTicket
  busy: boolean
  transitions?: ReturnType<typeof useTransitions>['data']
  failed: boolean
  retry: () => void
  move: (id: string, resolution?: string) => void
  browser: () => void
}) {
  return (
    <Dropdown
      align="start"
      trigger={
        <Button size="small" data-jira-action="status" title="Change status (S)" disabled={busy}>
          <StatusMark status={ticket.status} /> {ticket.status.name}
          <ChevronDown size={12} aria-hidden />
        </Button>
      }
    >
      {!transitions ? (
        <MenuItem disabled={!failed} onClick={retry}>
          {failed ? 'Couldn’t load statuses. Try again' : 'Loading statuses…'}
        </MenuItem>
      ) : !transitions.length ? (
        <MenuItem disabled>You can’t change this status</MenuItem>
      ) : (
        transitions.flatMap((item) => {
          const label =
            item.name.toLowerCase() === item.to.name.toLowerCase()
              ? item.to.name
              : `${item.to.name} · ${item.name}`
          if (item.needs.length)
            return (
              <MenuItem key={item.id} onClick={browser}>
                <StatusMark status={item.to} />
                <span>
                  {label}
                  <small className="jira-needs">Needs {item.needs.join(', ')}, open in Jira</small>
                </span>
              </MenuItem>
            )
          if (item.resolutions.length)
            return item.resolutions.map((resolution) => (
              <MenuItem
                key={item.id + ':' + resolution.id}
                onClick={() => move(item.id, resolution.id)}
              >
                <StatusMark status={item.to} />
                {item.to.name} as “{resolution.name}”
              </MenuItem>
            ))
          return (
            <MenuItem key={item.id} onClick={() => move(item.id)}>
              <StatusMark status={item.to} />
              {label}
            </MenuItem>
          )
        })
      )}
    </Dropdown>
  )
}

function Assignee({
  person,
  busy,
  take,
}: {
  person: JiraPerson | null
  busy: boolean
  take: () => void
}) {
  return (
    <span className="jira-fact">
      {person ? (
        <>
          <Avatar name={person.name} color={colorOf(person.id)} size={18} />
          {person.me ? 'You' : person.name}
        </>
      ) : (
        <>
          <UserRound size={14} className="text-faint" aria-hidden /> Unassigned
        </>
      )}
      {!person?.me && (
        <button
          type="button"
          className="jira-text-button"
          data-jira-action="assign"
          title="Assign to me (I)"
          disabled={busy}
          onClick={take}
        >
          Assign to me
        </button>
      )}
    </span>
  )
}

function Due({ ticket }: { ticket: JiraTicket }) {
  const due = dueLabel(ticket, Date.now())
  return due && <span className={`jira-fact jira-due jira-due-${due.tone}`}>{due.label}</span>
}

function Details({
  detail,
  open,
  browse,
}: {
  detail: JiraTicketDetail
  open: (url: string) => void
  browse: (url: string) => void
}) {
  return (
    <>
      <p className="jira-origin">
        {detail.kind}
        {detail.reporter && ` from ${detail.reporter.me ? 'you' : detail.reporter.name}`}
        <span title={longDate(detail.created)}>, {shortDate(detail.created)}</span>
      </p>
      <JiraLabels detail={detail} />
      <JiraBranches ticketId={detail.id} open={browse} />
      {hasContent(detail.description) ? (
        <JiraDocument body={detail.description} open={open} media={drawMedia} />
      ) : (
        <p className="jira-empty">No description.</p>
      )}
      <JiraAttachments />
      <JiraLinks detail={detail} />
    </>
  )
}

function Conversation({
  ticket,
  account,
  open,
  posted,
}: {
  ticket: JiraTicket
  account: JiraAccount
  open: (url: string) => void
  posted: () => void
}) {
  const comments = useComments(ticket.key)
  // The newest page comes first; people read downwards.
  const shown = comments.data && comments.data.pages.flatMap((page) => page.comments)
  // New comments shift the pages by one, so the same comment can be in two of them.
  const unique = shown && [...new Map(shown.map((item) => [item.id, item])).values()].reverse()
  const total = comments.data?.pages[0]?.total ?? 0
  return (
    <section aria-label="Comments" className="jira-comments">
      <h3>Comments {total > 0 && <span className="text-faint tabular-nums">{total}</span>}</h3>
      {comments.hasNextPage && (
        <button
          type="button"
          className="jira-text-button"
          disabled={comments.isFetchingNextPage}
          onClick={() => void comments.fetchNextPage()}
        >
          {comments.isFetchingNextPage ? 'Loading…' : 'Show earlier comments'}
        </button>
      )}
      {comments.error && !unique ? (
        <Notice action={{ label: 'Try again', run: () => void comments.refetch() }}>
          {`Comments couldn’t be loaded. ${jiraError(comments.error).message}`}
        </Notice>
      ) : (
        unique?.map((comment) => (
          <article key={comment.id} className="jira-comment" data-internal={comment.internal}>
            <Avatar
              name={comment.author?.name ?? '?'}
              color={colorOf(comment.author?.id ?? '')}
              size={26}
            />
            <div className="min-w-0 flex-1">
              <header>
                <strong>{comment.author?.me ? 'You' : (comment.author?.name ?? 'Someone')}</strong>
                <time dateTime={comment.created} title={longDate(comment.created)}>
                  {shortDate(comment.created)}
                </time>
                {comment.edited && <span>edited</span>}
                {comment.internal && (
                  <span role="img" aria-label="Internal note" title="Only your team sees this">
                    <LockKeyhole size={12} aria-hidden />
                  </span>
                )}
              </header>
              <JiraDocument body={comment.body} open={open} media={drawMedia} />
            </div>
          </article>
        ))
      )}
      <CommentForm
        ticket={ticket}
        site={account.site}
        posted={() => {
          posted()
          return comments.refetch()
        }}
      />
    </section>
  )
}

function CommentForm({
  ticket,
  site,
  posted,
}: {
  ticket: JiraTicket
  site: string
  posted: () => Promise<unknown>
}) {
  const { services } = useJira()
  const [text, setText] = useState(() => commentDraft.read(site, ticket.key))
  // A customer can't unread something, so writing to one is always a deliberate choice.
  const [toCustomer, setToCustomer] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight + 2}px`
  }, [text])
  async function send() {
    if (busy || !text.trim()) return
    setBusy(true)
    setProblem('')
    try {
      await services.comment(ticket.key, text, ticket.serviceDesk && !toCustomer)
      commentDraft.write(site, ticket.key, '')
      if (mounted.current) setText('')
      await posted()
    } catch (cause) {
      const failure = jiraError(cause)
      if (mounted.current)
        setProblem(
          failure.kind === 'unconfirmed'
            ? 'Jira didn’t confirm your comment. Check whether it appears above before sending again.'
            : `Your comment wasn’t sent. ${failure.message}`,
        )
      if (failure.kind === 'unconfirmed') await posted()
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  return (
    <form
      className="jira-write"
      data-customer={(ticket.serviceDesk && toCustomer) || undefined}
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      <textarea
        ref={field}
        aria-label={`Comment on ${ticket.key}`}
        data-jira-action="comment"
        placeholder={
          !ticket.serviceDesk
            ? 'Write a comment…'
            : toCustomer
              ? 'Reply to the customer…'
              : 'Write a note for your team…'
        }
        rows={2}
        maxLength={30_000}
        value={text}
        readOnly={busy}
        onChange={(event) => {
          setText(event.currentTarget.value)
          commentDraft.write(site, ticket.key, event.currentTarget.value)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            void send()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.blur()
          }
        }}
      />
      {problem && (
        <p role="alert" className="jira-problem px-3">
          {problem}
        </p>
      )}
      <div className="jira-write-bar">
        {ticket.serviceDesk && (
          <div role="radiogroup" aria-label="Who sees this" className="jira-audience">
            <button
              type="button"
              role="radio"
              aria-checked={!toCustomer}
              disabled={busy}
              onClick={() => setToCustomer(false)}
            >
              <LockKeyhole size={12} aria-hidden /> Internal note
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={toCustomer}
              disabled={busy}
              onClick={() => setToCustomer(true)}
            >
              <UserRound size={12} aria-hidden /> Customer
            </button>
          </div>
        )}
        <span className="flex-1" />
        <kbd>{modifier}↵</kbd>
        <Button type="submit" size="small" variant="primary" disabled={busy || !text.trim()}>
          {busy
            ? 'Sending…'
            : !ticket.serviceDesk
              ? 'Comment'
              : toCustomer
                ? 'Reply to customer'
                : 'Add note'}
        </Button>
      </div>
    </form>
  )
}
