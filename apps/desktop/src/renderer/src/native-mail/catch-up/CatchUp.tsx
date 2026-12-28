import { Spinner } from '@inlark/ui'
import { ChevronLeft, Star } from '@inlark/ui/icons'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NativeMailBody } from '../../NativeMailBody'
import { nativeMailKeys } from '../../native-mail-cache'
import { useSavedPreference } from '../../saved-preference'
import { AccountBadge } from '../accounts/AccountBadge'
import type { NativeBody, NativeMailClient, NativeMessage } from '../contracts'
import { messageText } from '../formatting'
import type { SenderBundle } from '../inbox/importance'
import { precacheNativeMessages } from '../precache'
import { useCachedRemote } from '../queries'
import { useNativeMailCache } from '../runtime'
import { useUnsubscribe } from '../use-unsubscribe'
import {
  catchUpOrder,
  catchUpView,
  openingText,
  passed,
  sendersToCheck,
  type UnopenedSender,
} from './catch-up'
import { Key } from './CatchUpEntry'
import { useSenderHistories } from './useSenderHistories'

export const catchUpPreference = 'catch-up-seen'
const nothingSeen: string[] = []
const validSeen = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === 'string')

function day(value?: string | null): string {
  const date = new Date(value ?? '')
  if (Number.isNaN(date.valueOf())) return ''
  const midnight = (time: Date) => new Date(time).setHours(0, 0, 0, 0)
  const days = Math.round((midnight(new Date()) - midnight(date)) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return date.toLocaleDateString(
    [],
    days < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' },
  )
}

function QuietButton({
  shortcut,
  children,
  ...props
}: {
  shortcut?: string
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  'aria-pressed'?: boolean
  'aria-expanded'?: boolean
}) {
  return (
    <button type="button" aria-keyshortcuts={shortcut} className="catch-up-quiet" {...props}>
      {children}
      {shortcut && <Key>{shortcut}</Key>}
    </button>
  )
}

function Issue({
  accountId,
  client,
  message,
  current,
  dim,
  open,
  go,
  toggle,
  keep,
  next,
  opened,
}: {
  accountId: string
  client: Pick<NativeMailClient, 'message'>
  message: NativeMessage
  current: boolean
  dim: boolean
  open: boolean
  go: () => void
  toggle: () => void
  keep?: () => void
  next: () => void
  opened: (body: NativeBody) => void
}) {
  const kept = !!message.keywords?.$flagged
  const sender = message.from?.[0]
  const body = useCachedRemote<NativeBody>(
    nativeMailKeys.message('gmail', accountId, message.id),
    () => client.message(accountId, message.id),
    current,
  )
  const text = body.value
  const opening = useMemo(
    () => (current && text ? openingText(messageText(text), message.subject) : ''),
    [current, text, message.subject],
  )
  // Reading it counts as opening it. Its first lines do not.
  const reported = useRef(false)
  useEffect(() => {
    if (!open) reported.current = false
    if (!open || !text || reported.current) return
    reported.current = true
    opened(text)
  })
  return (
    <article className="catch-up-issue" data-current={current || undefined} data-issue={message.id}>
      <button
        type="button"
        className="catch-up-headline"
        aria-expanded={current}
        onClick={current ? toggle : go}
      >
        <span className="catch-up-from">
          <span className="catch-up-sender">
            {sender?.name || sender?.email || 'Unknown sender'}
          </span>
          <span>{day(message.receivedAt)}</span>
          <AccountBadge of={message.id} />
          {kept && (
            <span className="ml-auto inline-flex items-center gap-1 text-star">
              <Star size={13} aria-hidden /> Kept
            </span>
          )}
        </span>
        <span className={`catch-up-title ${dim ? 'text-muted' : ''}`}>
          {message.subject || '(No subject)'}
        </span>
      </button>
      {current && (
        <>
          {open && text ? (
            <div className="mt-4">
              <NativeMailBody html={text.htmlBody} text={() => messageText(text)} />
            </div>
          ) : (
            <p className="catch-up-opening" aria-busy={body.fetching && !text}>
              {opening ||
                (text
                  ? 'This one is mostly pictures.'
                  : body.error
                    ? 'This one couldn’t be loaded.'
                    : '\u00a0')}
            </p>
          )}
          <div className="catch-up-actions">
            {!text && body.error ? (
              <QuietButton onClick={() => body.retry?.()} disabled={body.fetching}>
                Try again
              </QuietButton>
            ) : (
              <QuietButton shortcut="O" aria-expanded={open} onClick={toggle}>
                {open ? 'Close' : 'Read it here'}
              </QuietButton>
            )}
            {keep && (
              <QuietButton shortcut="S" onClick={keep}>
                {kept ? 'Don’t keep' : 'Keep'}
              </QuietButton>
            )}
            <QuietButton shortcut="J" onClick={next}>
              Next
            </QuietButton>
          </div>
        </>
      )}
    </article>
  )
}

function Unopened({
  accountId,
  sender,
  canUnsubscribe,
}: {
  accountId: string
  sender: UnopenedSender
  canUnsubscribe: boolean
}) {
  const latest = sender.messages.find((message) => message.unsubscribe?.host)
  const { state, request } = useUnsubscribe(
    latest && {
      accountId,
      emailId: latest.id,
      host: latest.unsubscribe!.host,
      sender: sender.name,
      subject: latest.subject,
    },
  )
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1">
      <div className="min-w-0 flex-[1_1_200px]">
        <p className="text-[15px] text-foreground">{sender.name}</p>
        <p className="mt-0.5 text-[13.5px] text-muted">
          {state === 'accepted'
            ? 'It can take a few days to stop.'
            : state === 'error'
              ? 'The sender didn’t confirm that. You can try again.'
              : `${sender.messages.length} new. None of the last ${sender.total} opened.`}
        </p>
      </div>
      {!latest || !canUnsubscribe ? null : state === 'accepted' ? (
        <span role="status" className="text-[13.5px] text-success">
          Request sent
        </span>
      ) : (
        <button
          type="button"
          className="catch-up-quiet -mr-2.5"
          aria-label={`Unsubscribe from ${sender.name}`}
          disabled={state === 'pending'}
          onClick={() => void request()}
        >
          {state === 'pending' && <Spinner size={13} />}
          {state === 'pending' ? 'Unsubscribing…' : 'Unsubscribe'}
        </button>
      )}
    </li>
  )
}

/** New newsletters on one page, read top to bottom, and put away together at the end. */
export function CatchUp({
  accountId,
  client,
  allMailId,
  newsletters,
  mail,
  active,
  close,
  keep,
  archive,
  opened,
  undo,
}: {
  accountId: string
  client: Pick<NativeMailClient, 'query' | 'message'>
  allMailId?: string
  /** The newsletters in the inbox now. */
  newsletters: readonly SenderBundle[]
  /** Everything in the inbox now, because keeping an issue moves it out of the newsletters. */
  mail: readonly NativeMessage[]
  /** Whether the keyboard belongs to this page. */
  active: boolean
  close: () => void
  /** Absent when this account can't be changed, like `archive`. */
  keep?: (message: NativeMessage) => void
  archive?: (messages: NativeMessage[]) => void
  opened: (body: NativeBody) => void
  undo: () => void
}) {
  const cache = useNativeMailCache()
  const [checking, setChecking] = useState(() => sendersToCheck(newsletters))
  const histories = useSenderHistories({ client, accountId, allMailId, senders: checking })
  const [order, setOrder] = useState(() =>
    catchUpOrder(newsletters, allMailId ? checking : [], histories),
  )
  const [saved, setSaved] = useSavedPreference(accountId, catchUpPreference, nothingSeen, validSeen)
  const seen = useMemo(() => new Set(saved), [saved])
  /** Where the reader is: an issue, `null` for the end, or nowhere yet. */
  const [chosen, setChosen] = useState<string | null>()
  const [reading, setReading] = useState('')
  const [ended, setEnded] = useState(false)
  const [archived, setArchived] = useState<{ ids: string[]; kept: number; ended: boolean }>()

  const byId = useMemo(() => new Map(mail.map((message) => [message.id, message])), [mail])
  const view = useMemo(
    () => catchUpView(order, byId, histories, seen),
    [order, byId, histories, seen],
  )
  const { issues, read, unopened, kept } = view
  const first = issues.find((message) => !seen.has(message.id))?.id ?? null
  const at = chosen === undefined || (chosen !== null && !byId.has(chosen)) ? first : chosen
  const finished = ended || at === null
  const position = at === null ? issues.length : issues.findIndex(({ id }) => id === at)
  const soFar = [
    ...view.soFar,
    ...issues.filter(({ id, keywords }) => id === at && !seen.has(id) && !keywords?.$flagged),
  ]

  // Archived mail that is back was undone or never left, so the page returns with it.
  const gone = archived?.ids.filter((id) => !byId.has(id)).length ?? 0
  const done = archived && gone > 0 ? archived : undefined
  const handled = new Set([...order.unread, ...order.read])
  const waiting = newsletters
    .flatMap((bundle) => bundle.messages)
    .filter((message) => !done?.ended || !handled.has(message.id)).length

  const page = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const moved = useRef(false)

  function go(to: string | null) {
    moved.current = true
    setSaved((current) => [
      ...new Set([...current.filter((id) => byId.has(id)), ...passed(issues, to)]),
    ])
    // Going back up from the end doesn't undo having reached it.
    if (to === null || at === null) setEnded(true)
    setReading('')
    setChosen(to)
  }
  function step(direction: 1 | -1) {
    const target = position + direction
    if (target >= 0) go(issues[target]?.id ?? null)
  }
  const current = issues[position]
  const toggle = (id: string) => setReading((value) => (value === id ? '' : id))
  function finish(everything: boolean) {
    const messages = everything ? view.all : soFar
    if (!archive || !messages.length) return
    setArchived({ ids: messages.map(({ id }) => id), kept, ended: everything })
    archive(messages)
  }
  /** Starts again with what is in the inbox now. */
  function restart() {
    const senders = sendersToCheck(newsletters)
    setChecking(senders)
    setOrder(catchUpOrder(newsletters, allMailId ? senders : [], histories))
    setArchived(undefined)
    setChosen(undefined)
    setReading('')
    setEnded(false)
  }

  const keys = useRef<(event: KeyboardEvent) => void>(() => {})
  keys.current = (event) => {
    if (!active || event.defaultPrevented || event.isComposing) return
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    if (
      event.target instanceof Element &&
      event.target.closest(
        'input, textarea, select, [contenteditable], dialog, [role="dialog"], [role="menu"], [role="listbox"]',
      )
    )
      return
    const key = event.key.toLowerCase()
    const down = key === 'j' || key === 'arrowdown'
    const up = key === 'k' || key === 'arrowup'
    let run: (() => void) | undefined
    if (key === 'escape') run = reading && !done ? () => setReading('') : close
    else if (done) run = key === 'j' && waiting ? restart : undefined
    // While an issue is open, the arrows scroll it.
    else if (reading && key.startsWith('arrow')) return
    else if (down) run = () => step(1)
    else if (up) run = () => step(-1)
    else if (key === 'o' && current) run = () => toggle(current.id)
    else if (key === 's' && current && keep) run = () => keep(current)
    else if (key === 'e') run = () => finish(finished)
    if (!run) return
    event.preventDefault()
    if (!event.repeat || down || up) run()
  }
  useEffect(() => {
    const listen = (event: KeyboardEvent) => keys.current(event)
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [])

  const doneShown = !!done
  useLayoutEffect(() => {
    const issue =
      !doneShown && at
        ? page.current?.querySelector<HTMLElement>(`[data-issue="${CSS.escape(at)}"]`)
        : undefined
    const target = issue ?? (doneShown ? page.current : end.current)
    ;(issue?.querySelector<HTMLElement>('button') ?? target)?.focus({ preventScroll: true })
    if (doneShown) page.current?.scrollTo({ top: 0 })
    else if (moved.current || !issue) target?.scrollIntoView({ block: 'nearest' })
  }, [at, doneShown])

  // The next few are ready before they are reached.
  const upcoming = issues.slice(position + 1, position + 4)
  const upcomingIds = upcoming.map(({ id }) => id).join()
  useEffect(() => {
    const controller = new AbortController()
    void precacheNativeMessages({
      cache,
      client,
      provider: 'gmail',
      accountId,
      messages: upcoming,
      signal: controller.signal,
      limit: 10,
    })
    return () => controller.abort()
    // The ids stand for the messages.
  }, [cache, client, accountId, upcomingIds])

  const others = unopened.reduce((sum, sender) => sum + sender.messages.length, 0)
  const summary = [
    issues.length
      ? `${issues.length} to read${others ? `, and ${others} more from senders you never open` : ''}.`
      : others
        ? `${others} from senders you never open.`
        : 'Nothing new to read.',
    kept ? `${kept} kept.` : '',
  ].join(' ')
  const keptNote =
    kept === 0
      ? 'You can undo this.'
      : kept === 1
        ? 'The one you kept stays in your inbox.'
        : `The ${kept} you kept stay in your inbox.`

  return (
    <section aria-label="Catch up on newsletters" className="catch-up">
      <header className="catch-up-bar">
        <button type="button" className="catch-up-quiet" onClick={close}>
          <ChevronLeft size={15} aria-hidden /> Inbox
        </button>
        {!done && !finished && archive && soFar.length > 0 && (
          <QuietButton shortcut="E" onClick={() => finish(false)}>
            Archive {soFar.length} so far
          </QuietButton>
        )}
      </header>
      <div ref={page} tabIndex={-1} className="catch-up-scroll">
        {done ? (
          <div className="catch-up-column catch-up-done">
            <h2 className="catch-up-heading">
              {done.ended ? 'You’re caught up' : 'Saved your place'}
            </h2>
            <p role="status" className="catch-up-done-note">
              {gone} archived.{done.kept ? ` ${done.kept} kept in your inbox.` : ''}
              {!done.ended && ' The rest will be here next time.'}
            </p>
            <div className="catch-up-actions">
              <QuietButton shortcut="Z" onClick={undo}>
                Undo
              </QuietButton>
              {waiting > 0 && (
                <QuietButton shortcut="J" onClick={restart}>
                  {done.ended ? `Read ${waiting} older` : 'Keep reading'}
                </QuietButton>
              )}
            </div>
          </div>
        ) : (
          <div className="catch-up-column">
            <h2 className="catch-up-heading">Catch up</h2>
            <p className="mt-2 mb-7 text-[15px] text-muted">{summary}</p>
            {issues.map((message, index) => (
              <Issue
                key={message.id}
                accountId={accountId}
                client={client}
                message={message}
                current={message.id === at}
                dim={index < position && seen.has(message.id)}
                open={reading === message.id}
                go={() => go(message.id)}
                toggle={() => toggle(message.id)}
                keep={keep && (() => keep(message))}
                next={() => step(1)}
                opened={opened}
              />
            ))}
            <div ref={end} tabIndex={-1} className="catch-up-end">
              {unopened.length > 0 && (
                <section aria-label="Senders you never open" className="mt-9">
                  <h3 className="catch-up-subheading">You never open these</h3>
                  <ul>
                    {unopened.map((sender) => (
                      <Unopened
                        key={sender.key}
                        accountId={accountId}
                        sender={sender}
                        canUnsubscribe={!!archive}
                      />
                    ))}
                  </ul>
                </section>
              )}
              {read.length > 0 && (
                <p className="mt-9 text-[14px] text-muted">
                  {read.length} you’ve already read {read.length === 1 ? 'is' : 'are'} still in your
                  inbox{archive ? ' and will be archived too' : ''}.
                </p>
              )}
              {archive && view.all.length > 0 && (
                <div className="mt-9 flex flex-wrap items-center gap-x-4.5 gap-y-3">
                  <button
                    type="button"
                    aria-keyshortcuts={finished ? 'E' : undefined}
                    className="catch-up-button"
                    data-ready={finished || undefined}
                    onClick={() => finish(true)}
                  >
                    Archive {kept ? 'the other' : 'all'} {view.all.length}
                    {finished && <Key>E</Key>}
                  </button>
                  <span className="text-[14px] text-muted">{keptNote}</span>
                </div>
              )}
              {!view.all.length && (
                <p className="mt-9 text-[14px] text-muted">
                  {kept ? keptNote : 'You’re caught up.'}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
