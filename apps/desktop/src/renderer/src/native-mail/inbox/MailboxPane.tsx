import { RefreshCw, Search, SlidersHorizontal, X } from '@inlark/ui/icons'
import type { ReactNode, RefObject } from 'react'
import { MailListLoading } from '../../LoadingStates'
import type { BulkMailAction } from '../../native-mail-selection'
import { NativeMessageRow as MessageRow, type MessageRowActions } from '../../NativeMessageRow'
import { NativeSelectionBar } from '../../NativeSelectionBar'
import type { SmartGroup, SmartMode } from '../../smart-inbox'
import type { NativeFolder, NativeList, NativeMailProvider, NativeMessage } from '../contracts'
import { muted } from '../controls'
import type { CachedRemoteResult } from '../queries'
import type { MailSearch } from '../search/useMailSearch'
import { SmartSection } from './SmartSection'
import type { MailSelection } from './useMailSelection'

const focusGroups = new Set<SmartGroup>(['priority', 'people'])
const unreadGroups = new Set<SmartGroup>([
  'priority',
  'starred',
  'people',
  'notifications',
  'newsletters',
])
export function MailboxPane({
  provider,
  title,
  folderId,
  activeFolder,
  showProjects,
  readerOpen,
  list,
  loading,
  refreshingMail,
  disconnecting,
  searchController,
  inbox,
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
  title: string
  folderId: string
  activeFolder?: NativeFolder
  showProjects: boolean
  readerOpen: boolean
  list: CachedRemoteResult<NativeList>
  loading: boolean
  refreshingMail: boolean
  disconnecting: boolean
  searchController: MailSearch
  inbox: {
    enabled: boolean
    mode: SmartMode
    selectedMode: SmartMode
    chooseMode: (mode: SmartMode) => void
    smart: [SmartGroup, NativeMessage[]][]
    dates: [string, NativeMessage[]][]
    auxiliary?: {
      active: 'follow-ups' | 'scheduled' | null
      choose: (tab: 'follow-ups' | 'scheduled') => void
      dueCount: number
      queuedCount: number
      disabled: boolean
    }
  }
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
    query: search,
    open: searchOpen,
    setOpen: setSearchOpen,
    clear: clearSearch,
  } = searchController
  const {
    enabled: canUseSmart,
    mode: smartMode,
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
  const selectableEntries =
    smartMode === 'classic'
      ? inboxGroups.flatMap(([, entries]) => entries)
      : smart.flatMap(([, entries]) => entries)
  const gmailSearching = provider === 'gmail' && !!search
  const auxiliary = inbox.auxiliary
  const tabs = [
    { id: 'classic', name: 'All messages', choose: () => setInboxMode('classic'), count: 0 },
    { id: 'unread', name: 'Unread', choose: () => setInboxMode('unread'), count: 0 },
    ...(auxiliary
      ? [
          {
            id: 'follow-ups',
            name: 'Follow-ups',
            choose: () => auxiliary.choose('follow-ups'),
            count: auxiliary.dueCount,
          },
          {
            id: 'scheduled',
            name: 'Scheduled',
            choose: () => auxiliary.choose('scheduled'),
            count: auxiliary.queuedCount,
          },
        ]
      : []),
    { id: 'focused', name: 'Focused', choose: () => setInboxMode('focused'), count: 0 },
  ]
  const activeTab = auxiliary?.active ?? inboxMode
  return (
    <section
      aria-label={title}
      onKeyDown={selectionKeys}
      className={
        showProjects
          ? 'hidden'
          : `flex min-h-0 min-w-0 flex-col ${readerOpen ? 'border-r border-border-strong' : ''}`
      }
    >
      <div className="px-5 pt-4">
        <div className="flex min-w-0 items-center gap-2 pb-3">
          <h2 className="truncate text-lg font-semibold">{title}</h2>
          {!inboxPanel && list.value?.total != null && (
            <span className="shrink-0 rounded-full bg-raised px-2 py-0.5 text-[10px] tabular-nums text-muted">
              {list.value.total.toLocaleString()}
            </span>
          )}
          <button
            type="button"
            aria-label="Refresh"
            title={list.fetching ? 'Refreshing messages…' : 'Refresh'}
            className="ml-auto rounded-md p-1.5 text-muted hover:bg-hover focus-visible:outline-2"
            onClick={() => refresh()}
            disabled={disconnecting}
          >
            <RefreshCw
              size={15}
              className={refreshingMail ? 'motion-safe:animate-spin' : undefined}
              aria-hidden
            />
          </button>
          <button
            type="button"
            aria-label={provider === 'gmail' ? 'Show mail search' : 'Show folder search'}
            title="Search · Ctrl/⌘ + F"
            aria-haspopup="dialog"
            aria-expanded={searchOpen}
            className="rounded-md p-1.5 text-muted hover:bg-hover focus-visible:outline-2"
            disabled={!folderId}
            onClick={() => setSearchOpen(true)}
          >
            <Search size={15} aria-hidden />
          </button>
        </div>
      </div>
      {search && (
        <div className="flex items-center gap-2 border-b border-border-strong/70 px-5 py-2 text-xs text-muted">
          <button
            type="button"
            className="min-w-0 flex-1 truncate text-left hover:text-foreground"
            onClick={() => setSearchOpen(true)}
            aria-label="Edit search"
          >
            Results for “{search}”
          </button>
          <button
            type="button"
            className="rounded p-1 hover:bg-hover focus-visible:outline-2"
            aria-label="Clear search"
            onClick={clearSearch}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}
      {canUseSmart && (
        <div
          role="group"
          aria-label="Inbox view"
          className="flex flex-wrap items-center gap-0.5 border-b border-border-strong/70 px-3"
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={activeTab === tab.id}
              disabled={auxiliary?.disabled}
              className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-40 ${tab.id === 'focused' ? 'ml-auto' : ''} ${activeTab === tab.id ? 'border-primary text-strong' : 'border-transparent text-muted'}`}
              onClick={tab.choose}
            >
              {tab.id === 'focused' && <SlidersHorizontal size={13} aria-hidden />}
              {tab.name}
              {tab.count > 0 && (
                <span className="rounded-full bg-raised px-1.5 text-[10px] tabular-nums">
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {inboxPanel ? (
        inboxPanel
      ) : (
        <>
          <NativeSelectionBar
            count={checkedEntries.length}
            total={selectableEntries.length}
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
          <div
            ref={listRef}
            tabIndex={-1}
            aria-label="Conversations"
            aria-busy={loading}
            className="@container relative min-h-0 flex-1 overflow-auto [overflow-anchor:none]"
          >
            {provider === 'gmail' && activeFolder?.role === 'drafts' && !search && (
              <p className="border-b border-border px-4 py-2 text-xs text-muted">
                Drafts saved in Gmail · Read-only here
              </p>
            )}
            {reminders}
            {smart.map(([group, items]) => (
              <SmartSection
                key={JSON.stringify([smartMode, scope, group])}
                group={group}
                entries={items}
                defaultOpen={(smartMode === 'focused' ? focusGroups : unreadGroups).has(group)}
                selected={selected}
                choose={chooseMessage}
                actions={listRowActions}
                selection={rowSelection}
                unsubscribe={rowUnsubscribe}
              />
            ))}
            {inboxGroups.map(([heading, items]) => (
              <section key={heading} aria-label={heading}>
                <h3
                  data-mail-motion={'heading-' + heading}
                  className="sticky top-0 z-10 border-b border-border/50 bg-background/95 px-5 py-2 text-[11px] font-medium text-muted"
                >
                  {heading}
                </h3>
                <ul>
                  {items.map((item) => (
                    <MessageRow
                      key={item.id}
                      item={item}
                      picked={selected === item.id}
                      choose={() => chooseMessage(item.id)}
                      actions={listRowActions}
                      selection={rowSelection(item)}
                      unsubscribe={rowUnsubscribe(item)}
                    />
                  ))}
                </ul>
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
            {loading && <MailListLoading label={search ? 'Searching mail' : 'Loading messages'} />}
            {folderState === 'empty' && (
              <p className={muted + ' p-5'}>This account has no mail folders.</p>
            )}
            {folderState === 'error' && (
              <p className={muted + ' p-5'} role="alert">
                Could not load folders. Try Refresh.
              </p>
            )}
            {folderId && !list.value?.emails.length && (list.value || list.error) && (
              <p
                role={search ? (list.error ? 'alert' : 'status') : undefined}
                className={muted + ' p-3'}
              >
                {list.error
                  ? gmailSearching
                    ? (list.errorMessage ?? 'Could not search Gmail. Try Refresh.')
                    : 'Could not load messages. Try Refresh.'
                  : search
                    ? 'No matching messages.'
                    : 'No messages on this page.'}
              </p>
            )}
          </div>
        </>
      )}
    </section>
  )
}
