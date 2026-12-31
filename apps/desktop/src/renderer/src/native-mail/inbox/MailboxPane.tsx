import { Notice } from '@inlark/ui'
import { useRef, type ReactNode, type RefObject } from 'react'
import { MailListLoading } from '../../LoadingStates'
import type { BulkMailAction } from '../../native-mail-selection'
import type { MessageRowActions } from '../../NativeMessageRow'
import { NativeSelectionBar } from '../../NativeSelectionBar'
import type { SmartGroup, SmartMode } from '../../smart-inbox'
import type { NativeFolder, NativeList, NativeMailProvider, NativeMessage } from '../contracts'
import { muted } from '../controls'
import type { Answers } from '../answers/answers'
import type { CachedRemoteResult } from '../queries'
import { MailboxHeading, type MailboxView } from './MailboxHeading'
import { MailRow, type MailRowCommands } from './MailRow'
import { ImportantInbox } from './ImportantInbox'
import type { ImportanceReason, ImportantInbox as Inbox, OpenParts } from './importance'
import { SmartSection } from './SmartSection'
import type { MailSelection } from './useMailSelection'
import { TrackingSection, type TrackingView } from '../tracking/TrackingSection'
import './important-inbox.css'

export function MailboxPane({
  provider,
  accountId,
  accountName,
  title,
  folderId,
  activeFolder,
  showProjects,
  covered,
  bar,
  list,
  loading,
  refreshingMail,
  search,
  results,
  elsewhere,
  own,
  inbox,
  answers,
  selection,
  actions: listRowActions,
  selected,
  chooseMessage,
  rowUnsubscribe,
  reminders,
  canArchive,
  scope,
  changeSelection,
  refresh,
  listRef,
  folderState,
  inboxPanel,
}: {
  provider: NativeMailProvider
  accountId: string
  accountName?: string
  title: string
  folderId: string
  activeFolder?: NativeFolder
  showProjects: boolean
  /** Something else has the screen, so the list waits behind it. */
  covered: boolean
  /** The search field and its tools, when the list has a column of its own. */
  bar?: ReactNode
  list: CachedRemoteResult<NativeList>
  loading: boolean
  refreshingMail: boolean
  /** The search the list is showing. */
  search: string
  /** How search results are narrowed and marked. */
  results?: {
    views: MailboxView[]
    active: string
    groups: [string, NativeMessage[]][]
    words: string[]
    /** Comes before the first result, such as people with that name. */
    start?: ReactNode
    /** Follows the last result, such as a way to look further back. */
    end?: ReactNode
    empty?: ReactNode
  }
  /** What other tabs have for the same search, above the emails. */
  elsewhere?: ReactNode
  /** The address of the account an email is in. */
  own: (id: string) => string | undefined
  inbox: {
    enabled: boolean
    selectedMode: SmartMode
    chooseMode: (mode: SmartMode) => void
    smart: [SmartGroup, NativeMessage[]][]
    dates: [string, NativeMessage[]][]
    /** The important-first view, while it is chosen. */
    important?: {
      inbox: Inbox
      open: OpenParts
      toggle: (part: string) => void
      archive?: (messages: NativeMessage[]) => void
      catchUp: () => void
      beyond: number
      tracking?: TrackingView
    }
    auxiliary?: {
      active: 'follow-ups' | 'scheduled' | null
      choose: (tab: 'follow-ups' | 'scheduled') => void
      dueCount: number
      queuedCount: number
      disabled: boolean
    }
  }
  /** What the emails say about codes, parcels and bills. */
  answers?: Answers
  selection: MailSelection
  actions?: MessageRowActions
  selected: string
  chooseMessage: (id: string) => void
  rowUnsubscribe: (item: NativeMessage) => ReactNode
  reminders?: ReactNode
  canArchive: boolean
  scope: string
  changeSelection: (action: BulkMailAction) => void
  refresh: () => void
  listRef: RefObject<HTMLDivElement | null>
  folderState?: 'empty' | 'error'
  inboxPanel?: ReactNode
}) {
  const {
    enabled: canUseSmart,
    selectedMode: inboxMode,
    chooseMode: setInboxMode,
    smart,
    dates: inboxGroups,
  } = inbox
  const {
    keys: selectionKeys,
    checkedEntries,
    actions: bulkActions,
    togglePage: togglePageSelection,
    clear: clearSelection,
    row: rowSelection,
  } = selection
  const entries = list.value?.emails ?? []
  const auxiliary = inbox.auxiliary
  const tracking = inbox.important?.tracking
  // Tracked mail can live outside the inbox, so an empty inbox still shows it.
  const showImportant = !!list.value && (entries.length > 0 || !!tracking)
  const views: MailboxView[] = [
    {
      id: 'important',
      name: 'Important first',
      choose: () => setInboxMode('important'),
      count: 0,
    },
    { id: 'classic', name: 'All mail', choose: () => setInboxMode('classic'), count: 0 },
    {
      id: 'unread',
      name: 'Unread',
      choose: () => setInboxMode('unread'),
      count: 0,
      secondary: true,
    },
    ...(auxiliary
      ? [
          {
            id: 'follow-ups',
            name: 'Follow-ups',
            choose: () => auxiliary.choose('follow-ups'),
            count: auxiliary.dueCount,
            secondary: true,
          },
          {
            id: 'scheduled',
            name: 'Scheduled',
            choose: () => auxiliary.choose('scheduled'),
            count: auxiliary.queuedCount,
            secondary: true,
          },
        ]
      : []),
  ]
  const activeTab = auxiliary?.active ?? inboxMode
  const commands = useRef<MailRowCommands>(null!)
  // Set while rendering, so rows drawn in this pass already read the current commands.
  commands.current = {
    choose: chooseMessage,
    actions: listRowActions,
    selection: rowSelection,
    unsubscribe: rowUnsubscribe,
  }
  const words = results?.words.join('\n')
  const day = new Date().toDateString()
  const row = (item: NativeMessage, reason?: ImportanceReason) => {
    const { checked, active, busy } = rowSelection(item)
    const answer = results ? undefined : answers?.get(item.id)
    return (
      <MailRow
        key={item.id}
        item={item}
        picked={selected === item.id}
        checked={checked}
        selecting={active}
        selectionBusy={busy}
        writable={!!listRowActions}
        busy={!!(listRowActions?.busy || listRowActions?.isBusy?.(item))}
        canArchive={!!listRowActions?.canArchive}
        canTrash={!!listRowActions?.canTrash}
        commands={commands}
        // A code is worth a second line in any view, because it can be copied there.
        reason={reason ?? (answer?.kind === 'code' ? 'Sign-in code' : undefined)}
        answer={answer}
        words={words}
        own={own(item.id)}
        accountId={accountId}
        scope={scope}
        day={day}
      />
    )
  }
  return (
    <section
      aria-label={title}
      onKeyDown={selectionKeys}
      // Covered rather than removed, so it keeps its scroll position.
      inert={covered && !showProjects}
      className={
        showProjects
          ? 'hidden'
          : `calm-mail @container flex min-h-0 min-w-0 flex-col ${covered ? 'invisible' : ''}`
      }
    >
      {bar}
      <div className="calm-column">
        <MailboxHeading
          title={title}
          account={accountName}
          views={results?.views ?? (canUseSmart ? views : [])}
          active={results?.active ?? activeTab}
          label={results ? 'Search in' : undefined}
          disabled={!results && auxiliary?.disabled}
          selectAll={
            listRowActions && !inboxPanel && selection.total > 0 && !checkedEntries.length
              ? togglePageSelection
              : undefined
          }
        />
      </div>
      {inboxPanel ? (
        <div className="calm-column flex min-h-0 flex-1 flex-col">{inboxPanel}</div>
      ) : (
        <>
          {checkedEntries.length > 0 && (
            <div className="calm-column">
              <NativeSelectionBar
                count={checkedEntries.length}
                total={selection.total}
                busy={selection.disabled}
                writable={!!listRowActions}
                canArchive={canArchive}
                canTrash={activeFolder?.role !== 'trash'}
                readAction={bulkActions.read}
                starAction={bulkActions.star}
                toggleAll={togglePageSelection}
                clear={clearSelection}
                run={(action) => void changeSelection(action)}
              />
            </div>
          )}
          <div
            ref={listRef}
            tabIndex={-1}
            aria-label="Conversations"
            aria-busy={loading}
            className="relative min-h-0 flex-1 overflow-auto [overflow-anchor:none] focus-visible:outline-none"
          >
            <div className="calm-column @container pb-6">
              {provider === 'gmail' && activeFolder?.role === 'drafts' && !search && (
                <p className="border-b border-border px-4 py-2 text-xs text-muted">
                  Drafts saved in Gmail · Read-only here
                </p>
              )}
              {reminders}
              {showImportant && inbox.important && (
                <ImportantInbox
                  key={scope}
                  {...inbox.important}
                  tracking={
                    tracking && (
                      <TrackingSection
                        view={tracking}
                        open={inbox.important.open}
                        toggle={inbox.important.toggle}
                        row={row}
                      />
                    )
                  }
                  row={row}
                  showAll={() => setInboxMode('classic')}
                />
              )}
              {smart.map(([group, items]) => (
                <SmartSection
                  key={JSON.stringify([scope, group])}
                  group={group}
                  entries={items}
                  row={(item) => row(item)}
                />
              ))}
              {results?.start}
              {elsewhere}
              {(results?.groups ?? inboxGroups).map(([heading, items]) => (
                <section key={heading} aria-label={heading}>
                  <h3
                    data-mail-motion={'heading-' + heading}
                    className="sticky top-0 z-10 bg-background px-5 pt-5 pb-1.5 text-[13px] font-semibold text-strong @max-[560px]:px-4 @max-[560px]:pt-3 @max-[560px]:text-[12px] @max-[560px]:text-muted"
                  >
                    {heading}
                  </h3>
                  <ul>{items.map((item) => row(item))}</ul>
                </section>
              ))}
              {provider === 'gmail' &&
                activeFolder?.role === 'inbox' &&
                entries.length > 0 &&
                entries.every((item) => item.threadSize === undefined) && (
                  <p className="border-b border-border px-4 py-1.5 text-[11px] text-muted">
                    Showing individual messages. Inbox grouping is unavailable.
                  </p>
                )}
              {entries.length > 0 && results?.end}
              {loading && (
                <MailListLoading label={search ? 'Searching mail' : 'Loading messages'} />
              )}
              {folderState === 'empty' && (
                <p className={muted + ' p-5'}>This account has no mail folders.</p>
              )}
              {folderState === 'error' && (
                <Notice
                  layout="page"
                  title="Your folders couldn’t be loaded."
                  action={{ label: 'Try again', run: refresh, disabled: refreshingMail }}
                >
                  Check your connection, then try again.
                </Notice>
              )}
              {folderId && !list.value?.emails.length && list.error && (
                <Notice
                  layout="page"
                  title={
                    search
                      ? 'Your search couldn’t be completed.'
                      : 'Your messages couldn’t be loaded.'
                  }
                  action={{
                    label: 'Try again',
                    run: list.retry ?? refresh,
                    disabled: list.fetching,
                  }}
                >
                  {list.errorMessage ?? 'Check your connection, then try again.'}
                </Notice>
              )}
              {folderId && !list.value?.emails.length && list.value && !list.error && !tracking && (
                <div role={search ? 'status' : undefined} className={muted + ' px-5 py-4'}>
                  {search
                    ? (results?.empty ?? 'No matching messages.')
                    : 'No messages on this page.'}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
