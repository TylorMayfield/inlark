import { Avatar, Button, Dropdown, IconButton, MenuItem, Notice } from '@inlark/ui'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ExternalLink,
  Eye,
  Link2,
  LockKeyhole,
  Package,
  UserRound,
} from '@inlark/ui/icons'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { copyContextText } from '../ContextMenus'
import { LoadingState } from '../LoadingStates'
import { longDate, shortDate } from '../mail-date'
import type { JiraAccount, JiraPerson, JiraTicket, JiraTicketDetail } from './contracts'
import { JiraBranches } from './JiraBranches'
import { JiraDocument, hasContent } from './JiraDocument'
import { JiraAttachments, JiraMedia, JiraPictures } from './JiraPictures'
import { JiraLabels, JiraLinks } from './JiraRelations'
import { CommentForm } from './JiraWrite'
import { colorOf, dueLabel, jiraError, linkedTicket } from './model'
import { useBranches, useComments, useTicket, useTransitions } from './queries'
import { useJira } from './runtime'
import { PriorityMark, StatusMark } from './StatusMark'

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
            <Button
              size="small"
              title={
                watching
                  ? 'You’re watching this ticket. Stop watching (W)'
                  : 'Watch this ticket (W)'
              }
              aria-pressed={watching}
              data-jira-action="watch"
              className="jira-watch jira-watch-button"
              disabled={change.isPending}
              onClick={() => change.mutate(() => services.watch(ticket.key, !watching))}
            >
              <Eye size={14} aria-hidden />
              {watching ? 'Watching' : 'Watch'}
            </Button>
            <CopyLink key={ticket.key} url={ticket.url} />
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

/** Copies the ticket's address in Jira, to send to someone. */
function CopyLink({ url }: { url: string }) {
  const [copy, setCopy] = useState<'done' | 'failed'>()
  useEffect(() => {
    if (!copy) return
    const timer = setTimeout(() => setCopy(undefined), 1500)
    return () => clearTimeout(timer)
  }, [copy])
  return (
    <>
      <IconButton
        label={
          copy === 'done'
            ? 'Link copied'
            : copy === 'failed'
              ? 'Couldn’t copy. Try again'
              : 'Copy link (U)'
        }
        data-jira-action="copy"
        onClick={() =>
          void copyContextText(url).then(
            () => setCopy('done'),
            () => setCopy('failed'),
          )
        }
      >
        {copy === 'done' ? <Check size={15} aria-hidden /> : <Link2 size={15} aria-hidden />}
      </IconButton>
      <span role="status" className="sr-only">
        {copy === 'done' ? 'Link copied' : copy === 'failed' ? 'Couldn’t copy the link' : ''}
      </span>
    </>
  )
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
  const pages = comments.data?.pages
  // Newest first, as the likeliest to be answered.
  const authors = useMemo(
    () => pages?.flatMap((page) => page.comments.flatMap(({ author }) => author ?? [])) ?? [],
    [pages],
  )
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
        account={account}
        authors={authors}
        posted={() => {
          posted()
          return comments.refetch()
        }}
      />
    </section>
  )
}
