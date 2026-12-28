import { Archive, ChevronDown, ChevronRight } from '@inlark/ui/icons'
import { IconButton } from '@inlark/ui'
import { useCallback, useSyncExternalStore, type ReactNode } from 'react'
import { nativeMailKeys } from '../../native-mail-cache'
import type { NativeBody, NativeMessage } from '../contracts'
import { messageSnippet } from '../formatting'
import { useNativeMailCache } from '../runtime'
import {
  bundleLimit,
  bundlePart,
  importantLimit,
  placeMessage,
  type ImportanceReason,
  type ImportantInbox as Inbox,
  type OpenParts,
  type SenderBundle,
} from './importance'

const count = (value: number, noun: string) =>
  `${value.toLocaleString()} ${noun}${value === 1 ? '' : 's'}`
const conversations = (bundles: SenderBundle[]) => bundles.flatMap((bundle) => bundle.messages)

function shortDate(value?: string | null): string {
  const date = new Date(value ?? '')
  if (Number.isNaN(date.valueOf())) return ''
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

/** Why the message is here, and its opening words once its text is saved on this device. */
export function ImportanceLine({
  accountId,
  message,
  reason,
}: {
  accountId: string
  message: NativeMessage
  reason: ImportanceReason
}) {
  const cache = useNativeMailCache()
  // Watches the saved message without ever asking for it.
  const data = useSyncExternalStore(
    useCallback((changed) => cache.client.getQueryCache().subscribe(changed), [cache]),
    () =>
      cache.client.getQueryData<NativeBody>(nativeMailKeys.message('gmail', accountId, message.id)),
  )
  const preview = message.preview || (data ? messageSnippet(data) : '')
  return (
    <>
      <span className={`shrink-0 ${reason.urgent ? 'text-star' : 'text-success'}`}>
        {reason.label}
      </span>
      {preview && <span className="min-w-0 truncate text-muted">{preview}</span>}
    </>
  )
}

const groupNames = { people: 'Other mail', notifications: 'Updates', newsletters: 'Newsletters' }

/** In an open message: where it was sorted, and the way to correct it. */
export function SortingLine({
  place,
  setImportant,
}: {
  place: ReturnType<typeof placeMessage>
  setImportant: (important: boolean) => void
}) {
  const important = 'reason' in place
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
      {important ? (
        <span className={place.reason.urgent ? 'text-star' : 'text-success'}>
          {place.reason.label}
        </span>
      ) : (
        <span>In {groupNames[place.category]}</span>
      )}
      <button
        type="button"
        className="rounded px-1 py-0.5 hover:bg-hover hover:text-foreground focus-visible:outline-2"
        onClick={() => setImportant(!important)}
      >
        {important ? 'Mark sender as not important' : 'Always show sender first'}
      </button>
    </p>
  )
}

function SectionHeading({
  title,
  detail,
  action,
}: {
  title: string
  detail?: string
  action?: ReactNode
}) {
  return (
    <div
      data-mail-motion={`heading-${title}`}
      className="flex min-h-8 items-center gap-2.5 px-5 pt-7 pb-1.5"
    >
      <h3 className="shrink-0 text-[14px] font-semibold text-strong">{title}</h3>
      {detail && <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{detail}</span>}
      {action}
    </div>
  )
}

function ShowMore({
  part,
  children,
  onClick,
}: {
  part: string
  children: ReactNode
  onClick: () => void
}) {
  return (
    <button
      type="button"
      data-mail-motion={`more-${part}`}
      className="mx-3 my-1 rounded-md px-2 py-1.5 text-xs text-muted hover:bg-hover hover:text-foreground focus-visible:outline-2"
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function BundleRow({
  bundle,
  open,
  toggle,
  archive,
  children,
}: {
  bundle: SenderBundle
  open: boolean
  toggle: () => void
  archive?: () => void
  children: ReactNode
}) {
  const subjects = [
    ...new Set(bundle.messages.map((message) => message.subject || '(No subject)')),
  ].slice(0, 2)
  const more = bundle.messages.length - subjects.length
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <li>
      <div className="mail-bundle" data-mail-motion={`bundle-${bundle.key}`}>
        <button
          type="button"
          data-mail-bundle={bundle.key}
          aria-expanded={open}
          className="mail-bundle-open"
          onClick={toggle}
        >
          <span className="grid place-items-center">
            {bundle.unread > 0 && (
              <span
                className="size-1.5 rounded-full bg-primary"
                role="img"
                aria-label={`${bundle.unread} unread`}
              />
            )}
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={`truncate ${bundle.unread ? 'font-semibold text-strong' : 'text-foreground'}`}
            >
              {bundle.name}
            </span>
            <span
              className="shrink-0 rounded-full bg-raised px-1.5 text-[10px] tabular-nums text-muted"
              aria-label={count(bundle.messages.length, 'conversation')}
            >
              {bundle.messages.length}
            </span>
          </span>
          <span className="truncate text-muted">
            {!open && subjects.join(', ') + (more > 0 ? `, and ${more} more` : '')}
          </span>
          <span className="mail-bundle-date">{shortDate(bundle.messages[0].receivedAt)}</span>
          <Chevron size={13} className="text-muted" aria-hidden />
        </button>
        {archive && (
          <IconButton
            label={`Archive all ${bundle.messages.length} from ${bundle.name}`}
            className="mail-bundle-archive"
            onClick={archive}
          >
            <Archive size={14} aria-hidden />
          </IconButton>
        )}
      </div>
      {open && <ul className="mail-bundle-messages">{children}</ul>}
    </li>
  )
}

/** Mail that needs the user first, and everything automated grouped by who sent it. */
export function ImportantInbox({
  tracking,
  inbox,
  open,
  toggle,
  row,
  archive,
  beyond,
  showAll,
}: {
  /** The tracked topics, above everything else while there are any. */
  tracking?: ReactNode
  inbox: Inbox
  open: OpenParts
  toggle: (part: string) => void
  row: (message: NativeMessage, reason?: ImportanceReason) => ReactNode
  /** Absent when this account or folder can't archive. */
  archive?: (messages: NativeMessage[]) => void
  /** How many older conversations this view doesn't cover. */
  beyond: number
  showAll: () => void
}) {
  const importantShown = open.has('all:important')
    ? inbox.important
    : inbox.important.slice(0, importantLimit)
  const importantHidden = inbox.important.length - importantShown.length
  const automated = [
    ['updates', 'Updates', 'service'],
    ['newsletters', 'Newsletters', 'sender'],
  ] as const
  return (
    <div className="important-inbox">
      {tracking}
      <section aria-label="Important">
        {tracking && <SectionHeading title="Important" />}
        {importantShown.length ? (
          <ul className={tracking ? undefined : 'pt-2'}>
            {importantShown.map((entry) => row(entry.message, entry.reason))}
          </ul>
        ) : (
          <p className={`px-5 pb-2 text-[13px] text-muted ${tracking ? 'pt-1' : 'pt-6'}`}>
            {tracking ? 'Nothing else needs you right now.' : 'Nothing needs you right now.'}
          </p>
        )}
        {importantHidden > 0 && (
          <ShowMore part="important" onClick={() => toggle('all:important')}>
            Show {importantHidden} more important
          </ShowMore>
        )}
      </section>
      {inbox.other.length > 0 && (
        <section aria-label="Other mail">
          <SectionHeading title="Other mail" detail={count(inbox.other.length, 'conversation')} />
          <ul>{inbox.other.map((message) => row(message))}</ul>
        </section>
      )}
      {automated.map(([section, title, noun]) => {
        const bundles = inbox[section]
        if (!bundles.length) return null
        const messages = conversations(bundles)
        const shown = open.has(`all:${section}`) ? bundles : bundles.slice(0, bundleLimit)
        const hidden = bundles.length - shown.length
        return (
          <section key={section} aria-label={title}>
            <SectionHeading
              title={title}
              detail={`${messages.length.toLocaleString()} from ${count(bundles.length, noun)}`}
              action={
                archive && (
                  <button
                    type="button"
                    className="shrink-0 rounded-md px-2 py-1 text-xs text-muted hover:bg-hover hover:text-foreground focus-visible:outline-2"
                    title={`Archive ${count(messages.length, 'conversation')} in ${title}`}
                    onClick={() => archive(messages)}
                  >
                    Archive all {messages.length}
                  </button>
                )
              }
            />
            <ul>
              {shown.map((bundle) => {
                if (bundle.messages.length === 1) return row(bundle.messages[0])
                const part = bundlePart(section, bundle.key)
                return (
                  <BundleRow
                    key={bundle.key}
                    bundle={bundle}
                    open={open.has(part)}
                    toggle={() => toggle(part)}
                    archive={archive && (() => archive(bundle.messages))}
                  >
                    {bundle.messages.map((message) => row(message))}
                  </BundleRow>
                )
              })}
            </ul>
            {hidden > 0 && (
              <ShowMore part={section} onClick={() => toggle(`all:${section}`)}>
                Show {count(hidden, `more ${noun}`)}
              </ShowMore>
            )}
          </section>
        )
      })}
      {beyond > 0 && (
        <p data-mail-motion="older" className="px-5 py-5 text-xs text-muted">
          This view covers your latest conversations.{' '}
          <button
            type="button"
            className="rounded text-foreground underline underline-offset-2 hover:text-strong focus-visible:outline-2"
            onClick={showAll}
          >
            See {beyond.toLocaleString()} older in All mail
          </button>
        </p>
      )}
    </div>
  )
}
