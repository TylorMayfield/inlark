import {
  defaultSettings,
  friendlyError,
  isDraft,
  mailtoDraft,
  replyTarget,
  scopeKey,
  unlinkedServerDrafts,
  type Address,
  type AuthValue,
  type Bootstrap,
  type Conversation,
  type Draft,
  type MailAction,
  type Mailbox,
  type MailQuery,
  type Message,
  type MutationTarget,
  type SubmissionSummary,
  type UpdateStatus,
  type View,
} from '@inlark/core'
import {
  Button,
  Checkbox,
  cn,
  Dropdown,
  EmptyState,
  IconButton,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  Spinner,
  useContextMenuTrigger,
} from '@inlark/ui'
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  FolderInput,
  Inbox,
  Mail,
  MailOpen,
  MoreHorizontal,
  PenLine,
  RefreshCw,
  Rows3,
  Search,
  Send,
  ShieldCheck,
  ShieldX,
  SlidersHorizontal,
  SquarePen,
  Star,
  Trash2,
  Undo2,
  WifiOff,
  X,
} from '@inlark/ui/icons'
import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { version as packagedVersion } from '../../../package.json'
import { targetAccounts, targetLimit } from './account-limits'
import { AccountMark } from './AccountMark'
import { api, isDemo } from './api'
import {
  ConfirmActionDialog,
  FilterDialog,
  FolderDialog,
  ShortcutDialog,
  type FolderDialogState,
} from './AppDialogs'
import { AuthAnnouncer, authCommandLabel, authKey, linkHost, runAuth } from './auth-action'
import {
  clearDecryptedCache,
  localDeleteDraft,
  localDrafts,
  localSaveDraft,
  queryClient,
} from './cache'
import { CommandPalette, type Command } from './CommandPalette'
import { conversationContextTargets } from './context-menu-actions'
import { conversationMenu } from './conversation-menu'
import { ConversationList, type ConversationListHandle } from './ConversationList'
import { useMailRemovalMotion } from './use-mail-removal-motion'
import { deletable, DraftRows, DraftSelectionBar, type DraftItem } from './DraftList'
import { emptyListState } from './empty-states'
import { useUnlock } from './encryption-actions'
import { lockVault, useEncryption } from './encryption-ui'
import { noteFirstKey, restartFirstKeys, startFirstKeys, updateFirstKeys } from './first-keys'
import { expectsAccounts } from './first-run'
import { useHeldSends } from './held-sends'
import { HintIconButton } from './HintIconButton'
import { Home } from './Home'
import { IndexingMeter } from './IndexingMeter'
import { conversationCommands } from './legacy-mail/conversation-commands'
import { navigationCommands } from './legacy-mail/navigation-commands'
import { preferenceCommands } from './legacy-mail/preference-commands'
import { useMailCompose } from './legacy-mail/useMailCompose'
import { MailListLoading, MessageLoading } from './LoadingStates'
import { MailActivity } from './mail-activity'
import { MailActivityStatus } from './MailActivityStatus'
import { MailSearchModal } from './MailSearchModal'
import {
  clearColorOverrides,
  countLightSwitch,
  defaultColors,
  useColorSwitch,
} from './message-colors'
import { MoveDialog } from './MoveDialog'
import {
  forgettable,
  isLeaving,
  leavesList,
  listConversations,
  requestTime,
  targetKey,
  withPendingFlags,
  type ListPage,
  type PendingChange,
} from './pending-changes'
import { Reader, type UnsubscribeState } from './Reader'
import { reloader } from './reload'
import {
  draftMatches,
  locationOptions,
  matchesWords,
  widerLocation,
  type MailLocation,
} from './search-scope'
import { focusAfterRemoval, selectConversation, stepIndex } from './selection'
import { SubmissionList } from './SendingStatus'
import { serial } from './serial'
import {
  ignoreInputsForCommand,
  sameBinding,
  ShortcutHint,
  useShortcutHandlers,
  useShortcuts,
  useShortcutText,
} from './shortcuts'
import { Sidebar, views } from './Sidebar'
import { openSupportPage } from './SupportCard'
import type { LiveToast, ToastInput } from './toast-stack'
import { ProgressToast, Toaster, toasts } from './Toasts'
import { UpdateNotice } from './UpdateNotice'
import { offersAction } from './view-actions'
import { Welcome } from './Welcome'
const Composer = lazy(() => import('./Composer').then((m) => ({ default: m.Composer })))
const SettingsPanel = lazy(() => import('./Settings').then((m) => ({ default: m.SettingsPanel })))

const discardKeys = (item: DraftItem) =>
  item.kind === 'local' && item.draft.serverId
    ? [item.key, 'server:' + scopeKey(item.draft.accountId, item.draft.serverId)]
    : [item.key]
/** Reloads what the window shows; a burst of requests shares one reload. */
const refresh = reloader(queryClient)
/**
 * Sends changes to mail to the server one at a time, in the order they were made, though the
 * window shows each at once: the user's actions, their undos, and marking an opened conversation
 * read. A later change never overtakes an earlier one on the same conversation, and none can
 * change which conversations match while an action on every matching conversation lists them.
 */
const inOrder = serial()
export function App() {
  const route = useSearch({ from: '/' }),
    navigate = useNavigate()
  const boot = useQuery({ queryKey: ['bootstrap'], queryFn: () => api.bootstrap() })
  const bootstrap: Bootstrap = boot.data || {
    accounts: [],
    settings: defaultSettings,
    secureStorage: false,
    demo: isDemo,
    version: packagedVersion,
  }
  const { accounts, settings } = bootstrap
  /** Whether this device had an account when inlark last ran, known before anything loads. */
  const [hadAccounts] = useState(() =>
    expectsAccounts(
      localStorage.getItem('has-accounts'),
      // Mail kept from an earlier session is restored before the window first renders.
      queryClient
        .getQueryCache()
        .findAll()
        .some((q) => q.queryKey[0] === 'mailboxes' || q.queryKey[0] === 'mail'),
    ),
  )
  useEffect(() => {
    if (boot.data) localStorage.setItem('has-accounts', String(accounts.length > 0))
  }, [!!boot.data, accounts.length])
  /**
   * Nothing is connected yet, so the window is the welcome screen instead of an empty mailbox.
   * A first launch stays blank for the moment it takes to find that out, rather than flashing
   * the mailbox's frame.
   */
  const firstRun = boot.data ? !accounts.length : !hadAccounts && !boot.isError
  /** Set while the window settles in after the first account was connected. */
  const [arriving, setArriving] = useState(false)
  const welcomed = useRef(false)
  useEffect(() => {
    if (!boot.data) return
    if (!accounts.length) welcomed.current = true
    else if (welcomed.current) {
      // The first account is connected, from the welcome screen or from Settings opened over it.
      welcomed.current = false
      updateFirstKeys(startFirstKeys)
      setArriving(true)
    }
  }, [!!boot.data, accounts.length])
  const view = (
    views.some((v) => v.id === route.view) || route.view === 'all' ? route.view : 'inbox'
  ) as View
  const homeActive = !route.q && !route.folder && (route.view === 'home' || !route.view)
  const [collapsed, setCollapsed] = useState(localStorage.getItem('sidebar-collapsed') === 'true')
  const [density, setDensity] = useState<'compact' | 'comfortable'>(() =>
    localStorage.getItem('mail-density') === 'comfortable' ? 'comfortable' : 'compact',
  )
  const [inboxStyle, setInboxStyle] = useState<'standard' | 'notched'>(() =>
    localStorage.getItem('mail-inbox-style') === 'notched' ? 'notched' : 'standard',
  )
  const encryption = useEncryption()
  const [unlock, unlockDialog] = useUnlock()
  const [settingsOpen, setSettingsOpen] = useState(false),
    [settingsTab, setSettingsTab] = useState('general'),
    [addingAccount, setAddingAccount] = useState(false)
  const {
    draft: composer,
    setDraft: setComposer,
    compose,
  } = useMailCompose({
    accounts,
    settings,
    selectedAccountId: route.account,
    client: api,
    cache: queryClient,
    openAccounts: () => openSettings('accounts'),
    notify: (text, tone) => toasts.show({ text, tone }),
    fail: (cause) => toasts.show({ text: friendlyError(cause), tone: 'error' }),
  })
  const [paletteOpen, setPaletteOpen] = useState(false),
    [help, setHelp] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false),
    [search, setSearch] = useState(route.q || '')
  const [filters, setFilters] = useState<Partial<MailQuery>>({}),
    [filterOpen, setFilterOpen] = useState(false)
  const [selected, setSelected] = useState(new Set<string>()),
    [focused, setFocused] = useState(''),
    [allMatching, setAllMatching] = useState(false)
  const undoTarget = useSyncExternalStore(toasts.subscribe, toasts.undoTarget)
  const [mailActivity] = useState(() => new MailActivity())
  /** Whether an action on every matching conversation is running; nothing else runs meanwhile. */
  const [busy, setBusy] = useState(false),
    [progress, setProgress] = useState('')
  /** Actions the list already shows as done while the server carries them out. */
  const [pending, setPending] = useState<readonly PendingChange[]>([]),
    pendingNow = useRef(pending),
    changeIds = useRef(0),
    /** How many of them the server hasn't answered yet. */
    [unanswered, setUnanswered] = useState(0)
  /** Keeps `pendingNow` current within the same event, for a key pressed twice in a row. */
  const updatePending = (
    update: (current: readonly PendingChange[]) => readonly PendingChange[],
  ) => {
    pendingNow.current = update(pendingNow.current)
    setPending(pendingNow.current)
  }
  /** Whether a held next or previous key is skimming past conversations. */
  const [skimming, setSkimming] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({ phase: 'idle' })
  const [folderDialog, setFolderDialog] = useState<FolderDialogState>()
  const [moveTargets, setMoveTargets] = useState<MutationTarget[]>(),
    [confirmAction, setConfirmAction] = useState<MailAction>()
  const confirmTargets = useRef<MutationTarget[] | undefined>(undefined)
  const listRef = useRef<HTMLDivElement>(null),
    listHandle = useRef<ConversationListHandle>(null),
    offsets = useRef(new Map<string, number>()),
    lastRead = useRef('')
  const selectionAnchor = useRef<string | undefined>(undefined)
  const [draftSelected, setDraftSelected] = useState(new Set<string>()),
    draftAnchor = useRef<string | undefined>(undefined)
  const [unsubscribes, setUnsubscribes] = useState(new Map<string, 'pending' | 'done'>())
  // Keep successful deletions hidden for this session; delayed server results can still be stale.
  const [discarding, setDiscarding] = useState(new Set<string>())
  const pendingMailto = useRef<string | undefined>(undefined)
  const notify = (text: string, tone?: 'error' | 'info') => toasts.show({ text, tone })
  const fail = (error: unknown) => notify(friendlyError(error), 'error')
  const heldSends = useHeldSends({ onReopen: setComposer })
  const shortcuts = useShortcuts()
  const keys = useShortcutText()
  const explain = ({ account, reason }: { account: { name: string }; reason: string }) =>
    notify((accounts.length > 1 ? account.name + ' · ' : '') + reason, 'info')
  const account = accounts.find((a) => a.id === route.account),
    folderAccountId = account?.id || accounts[0]?.id || ''
  const boxes = useQuery({
    queryKey: ['mailboxes', folderAccountId],
    queryFn: () => api.mailboxes(folderAccountId),
    enabled: !!folderAccountId,
  })
  const mailboxCounts = useQueries({
    queries: accounts.map((a) => ({
      queryKey: ['mailboxes', a.id],
      queryFn: () => api.mailboxes(a.id),
      enabled: a.status === 'connected',
    })),
    combine: (results) =>
      results.reduce(
        (counts, result, index) => {
          const account = accounts[index]
          if (account) counts.boxesByAccount[account.id] = result.data || []
          if (account)
            counts.readyByAccount[account.id] =
              account.status === 'connected' && result.data !== undefined && !result.isError
          if (result.isError) counts.failed = true
          if (account?.status !== 'connected') return counts
          for (const box of result.data || []) {
            if (box.role === 'inbox') {
              counts.unread += box.unreadEmails
              counts.byAccount[box.accountId] = box.unreadEmails
            }
            if (box.role === 'drafts') counts.drafts += box.totalEmails
          }
          return counts
        },
        {
          unread: 0,
          drafts: 0,
          byAccount: {} as Record<string, number>,
          boxesByAccount: {} as Record<string, Mailbox[]>,
          readyByAccount: {} as Record<string, boolean>,
          failed: false,
        },
      ),
  })
  const currentFolder = boxes.data?.find((b) => b.id === route.folder)
  // A search narrows the list the user is looking at; it never moves them somewhere else.
  const query: MailQuery = useMemo(
    () => ({
      view,
      // A remembered location can name an account that was removed since; show all mail instead.
      accountId: accounts.some((a) => a.id === route.account) ? route.account : undefined,
      mailboxId: route.folder,
      text: route.q || undefined,
      ...filters,
    }),
    [view, route.account, route.folder, route.q, filters, accounts],
  )
  const queryId = JSON.stringify(query)
  const prepareRemoval = useMailRemovalMotion(listRef, queryId)
  useEffect(() => {
    setSelected(new Set())
    setAllMatching(false)
    setFocused('')
    selectionAnchor.current = undefined
  }, [queryId])
  const mail = useInfiniteQuery({
    queryKey: ['mail', query],
    // Each page notes when it was asked for, to tell which actions it can't show yet.
    queryFn: async ({ pageParam }): Promise<ListPage> => {
      const requestedAt = requestTime()
      return { ...(await api.query(query, pageParam)), requestedAt }
    },
    initialPageParam: undefined as Record<string, number> | undefined,
    getNextPageParam: (last) => last.next,
    enabled: accounts.length > 0,
  })
  const conversations = useMemo(
    () => listConversations(mail.data?.pages || [], pending, queryId),
    [mail.data, pending, queryId],
  )
  /** The pages of the list a change was made in, as they're kept now. */
  const listPages = (change: PendingChange) =>
    queryClient.getQueryData<{ pages: ListPage[] }>(['mail', JSON.parse(change.list)])?.pages
  useEffect(() => {
    if (pending.some((change) => forgettable(change, listPages(change))))
      updatePending((current) =>
        current.filter((change) => !forgettable(change, listPages(change))),
      )
  }, [pending, mail.data])
  // When the focused conversation leaves the list, deleted here or elsewhere, focus moves on to
  // the one that takes its place, so the next key carries on from there instead of the top.
  const shown = useRef({ queryId, keys: [] as string[] })
  useLayoutEffect(() => {
    const before = shown.current
    const keys = conversations.map((c) => c.key)
    shown.current = { queryId, keys }
    if (before.queryId !== queryId || !focused) return
    const present = new Set(keys)
    if (present.has(focused)) return
    const next = focusAfterRemoval(
      before.keys,
      new Set(before.keys.filter((key) => !present.has(key))),
      focused,
      settings.afterArchive === 'previous' ? 'previous' : 'next',
    )
    if (next !== focused) setFocused(next ?? '')
  }, [conversations])
  const total = mail.data?.pages[0]?.total || 0
  // Accounts still indexing may be missing older mail, so their results are never the whole story.
  const incomplete = useMemo(
    () =>
      [...new Set(mail.data?.pages.flatMap((p) => p.incompleteAccounts || []) || [])]
        .map((id) => accounts.find((a) => a.id === id))
        .filter((a): a is (typeof accounts)[number] => !!a),
    [mail.data, accounts],
  )
  const drafts = useQuery({
    queryKey: ['drafts'],
    queryFn: async () => {
      const values = await Promise.all([api.drafts(), localDrafts()])
      const merged = new Map<string, Draft>()
      for (const draft of values[0])
        if (draft.encryption === 'encrypt') await localDeleteDraft(draft.id)
      for (const draft of values.flat()) {
        const old = merged.get(draft.id)
        if (
          !old ||
          (old.encryption !== 'encrypt' &&
            old.status !== 'sent' &&
            old.status !== 'uncertain' &&
            old.status !== 'sending' &&
            old.updatedAt < draft.updatedAt)
        )
          merged.set(draft.id, draft)
      }
      return [...merged.values()]
        .filter((d) => accounts.some((a) => a.id === d.accountId) && d.status !== 'sent')
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },
    enabled: !!accounts.length,
  })
  // The server searches its own drafts; drafts that only exist here are matched on this device.
  const localDraftsHere = useMemo(
    () =>
      (drafts.data || []).filter(
        (draft) =>
          (!route.account || draft.accountId === route.account) &&
          (!route.q || draftMatches(draft, route.q)),
      ),
    [drafts.data, route.account, route.q],
  )
  const allDraftItems = useMemo<DraftItem[]>(
    () => [
      ...unlinkedServerDrafts(conversations, drafts.data || []).map((message) => ({
        kind: 'server' as const,
        key: 'server:' + scopeKey(message.accountId, message.id),
        message,
      })),
      ...localDraftsHere.map((draft) => ({
        kind: 'local' as const,
        key: 'local:' + draft.id,
        draft,
      })),
    ],
    [conversations, drafts.data, localDraftsHere],
  )
  const draftItems = allDraftItems.filter((item) => !discarding.has(item.key))
  const submissions = useQuery({
    queryKey: ['submissions'],
    queryFn: () => api.submissions(),
    enabled: !!accounts.length,
  })
  const pendingSends = (submissions.data || []).filter((s) =>
    accounts.some((a) => a.id === s.accountId),
  )
  const pendingSendsHere = pendingSends.filter(
    (s) =>
      (!route.account || s.accountId === route.account) &&
      (!route.q ||
        matchesWords(
          [s.subject, ...(s.rejected || []).flatMap((a) => [a.name, a.email])],
          route.q,
        )),
  )
  const readerAccount = accounts.find((a) => a.id === route.threadAccount)
  const listed = conversations.find(
    (c) => c.id === route.thread && c.accountId === route.threadAccount,
  )
  const thread = useQuery({
    queryKey: ['thread', route.threadAccount, route.thread],
    queryFn: () => api.conversation(route.threadAccount!, route.thread!),
    // While a held key skims past conversations, only the one it stops at is loaded.
    enabled: !!route.thread && !!readerAccount && !skimming,
    // Open instantly from the list summary; bodies arrive a moment later.
    placeholderData: listed
      ? [...listed.messages].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
      : undefined,
  })
  /** The open conversation as the user left it, with read and star changes still on their way. */
  const threadMessages = useMemo(
    () =>
      thread.data && route.thread && route.threadAccount
        ? withPendingFlags(thread.data, pending, scopeKey(route.threadAccount, route.thread))
        : thread.data,
    [thread.data, pending, route.thread, route.threadAccount],
  )
  useEffect(() => {
    localStorage.setItem('mail-density', density)
  }, [density])
  useEffect(() => {
    localStorage.setItem('mail-inbox-style', inboxStyle)
  }, [inboxStyle])
  const blocked =
    !!composer ||
    settingsOpen ||
    paletteOpen ||
    searchOpen ||
    help ||
    filterOpen ||
    !!folderDialog ||
    !!moveTargets ||
    !!confirmAction
  const go = (next: Partial<typeof route>, reset = true) => {
    if (reset) {
      setSelected(new Set())
      setDraftSelected(new Set())
      setAllMatching(false)
      setFilters({})
      if (next.view === 'home') setFocused('')
    }
    void navigate({ to: '/', search: reset ? next : { ...route, ...next } })
  }
  const back = () => {
    go({ thread: undefined, threadAccount: undefined }, false)
    lastRead.current = ''
  }
  const open = (c: Conversation) => {
    if (listRef.current) offsets.current.set(queryId, listRef.current.scrollTop)
    setFocused(c.key)
    go({ thread: c.id, threadAccount: c.accountId }, false)
  }
  const targets = (): MutationTarget[] =>
    route.thread
      ? [{ accountId: route.threadAccount!, threadId: route.thread }]
      : conversations
          .filter((c) => selected.has(c.key) || (!selected.size && c.key === focused))
          .map((c) => ({ accountId: c.accountId, threadId: c.id }))
  const deselect = (keys: ReadonlySet<string>) =>
    setSelected((current) =>
      [...current].some((key) => keys.has(key))
        ? new Set([...current].filter((key) => !keys.has(key)))
        : current,
    )
  const act = async (
    action: MailAction,
    explicit?: MutationTarget[],
    mailboxId?: string,
    confirmed = false,
  ) => {
    // An action on every matching conversation runs alone, with its progress in the footer.
    if (busy) return
    const bulk = allMatching && !explicit
    // A server that can't do this safely explains why instead of failing halfway.
    const limit = targetLimit(
      accounts,
      bulk
        ? route.account
          ? [route.account]
          : accounts.map((a) => a.id)
        : targetAccounts(explicit || targets()),
      action,
    )
    if (limit) {
      explain(limit)
      return
    }
    if (!confirmed && (bulk || action === 'destroy')) {
      confirmTargets.current = explicit
      setConfirmAction(action)
      return
    }
    // A conversation on its way out has already left; a key pressed again before the reader
    // moved on must not act on it twice.
    const chosen = (explicit || targets()).filter((t) => !isLeaving(pendingNow.current, t))
    if (!chosen.length && !bulk) return
    const leaves = leavesList(action)
    // Triage flows straight into the next conversation instead of bouncing to the list.
    const current = conversations.findIndex(
      (c) => c.id === route.thread && c.accountId === route.threadAccount,
    )
    const preference = settings.afterArchive || 'next'
    const neighbor =
      route.thread && leaves && current >= 0 && preference !== 'list'
        ? preference === 'next'
          ? (conversations[current + 1] ?? conversations[current - 1])
          : (conversations[current - 1] ?? conversations[current + 1])
        : undefined
    // The window shows the action at once, and keeps showing it on anything asked for before the
    // server answered, whatever reloads meanwhile. The next action can be taken straight away.
    const change: PendingChange | undefined = bulk
      ? undefined
      : { id: ++changeIds.current, action, keys: new Set(chosen.map(targetKey)), list: queryId }
    const updateChange = (update: Partial<PendingChange>) =>
      change &&
      updatePending((current) => current.map((c) => (c.id === change.id ? { ...c, ...update } : c)))
    if (change) {
      if (action === 'archive' || action === 'trash' || action === 'destroy')
        prepareRemoval(change.keys)
      updatePending((current) => [...current, change])
      setUnanswered((count) => count + 1)
      if (leaves) deselect(change.keys)
    } else setBusy(true)
    if (route.thread && (leaves || action === 'unread')) {
      if (neighbor) open(neighbor)
      else back()
    }
    const activityId = mailActivity.start({
      text: {
        archive: 'Archiving…',
        trash: 'Moving to trash…',
        spam: 'Marking as spam…',
        read: 'Marking as read…',
        unread: 'Marking as unread…',
        star: 'Adding star…',
        unstar: 'Removing star…',
        move: 'Moving…',
        restore: 'Restoring to inbox…',
        notSpam: 'Moving to inbox…',
        destroy: 'Deleting permanently…',
      }[action],
      detail: 'Waiting for your mail server to confirm.',
    })
    try {
      const result = await inOrder(() =>
        bulk ? api.mutateAll(query, action) : api.mutate({ targets: chosen, action, mailboxId }),
      )
      // Whatever is asked for from now on shows what the server did, including what it couldn't.
      updateChange({ answeredAt: requestTime() })
      const count = bulk ? result.changed : chosen.length
      const confirmation = {
        tone: result.failures.length ? 'error' : undefined,
        text: result.failures.length
          ? result.changed + ' updated · ' + result.failures[0]
          : (count > 1 ? count.toLocaleString() + ' conversations · ' : '') +
            {
              archive: 'Archived',
              trash: 'Moved to trash',
              spam: 'Marked as spam',
              read: 'Marked as read',
              unread: 'Marked as unread',
              star: 'Starred',
              unstar: 'Star removed',
              move: 'Moved',
              restore: 'Restored to inbox',
              notSpam: 'Moved to inbox',
              destroy: 'Permanently deleted',
            }[action],
        undoId: result.undoId,
      } as const
      toasts.show(confirmation)
      mailActivity.finish(activityId, {
        state: result.failures.length ? 'error' : 'success',
        text: confirmation.text,
        detail: result.failures.length
          ? 'Some changes could not be confirmed.'
          : 'Confirmed by your mail server.',
      })
      if (action === 'archive' && result.changed) noteFirstKey('archive')
      if (change) deselect(change.keys)
      else {
        setSelected(new Set())
        setAllMatching(false)
      }
    } catch (e) {
      // Nothing changed, so the conversations are shown as they were right away.
      if (change) updatePending((current) => current.filter((c) => c.id !== change.id))
      mailActivity.finish(activityId, {
        state: 'error',
        text: 'Change not confirmed.',
        detail: friendlyError(e),
      })
      fail(e)
    } finally {
      if (change) setUnanswered((count) => count - 1)
      else {
        setBusy(false)
        setProgress('')
      }
      await refresh()
      // The open conversation has reloaded too; the change is forgotten once its list has.
      updateChange({ settled: true })
    }
  }
  const openMove = (chosen: MutationTarget[]) => {
    const limit = targetLimit(accounts, targetAccounts(chosen), 'move')
    if (limit) explain(limit)
    else if (chosen.length) setMoveTargets(chosen)
  }
  /** Why the current conversation or selection can't take this action, if it can't. */
  const unavailable = (action: MailAction) =>
    targetLimit(
      accounts,
      allMatching
        ? route.account
          ? [route.account]
          : accounts.map((a) => a.id)
        : targetAccounts(targets()),
      action,
    )?.reason
  const onMailto = (url: string) => {
    try {
      if (!accounts.length) {
        // The welcome screen is already asking for an account; the message opens once one exists.
        pendingMailto.current = url
        notify('Connect an account and inlark starts your message.', 'info')
        return
      }
      void compose(undefined, 'reply', mailtoDraft(url))
    } catch (e) {
      fail(e)
    }
  }
  /**
   * `repeat` is set for the repeats of a held key, which skim without loading each conversation.
   * `byKey` is set when a shortcut asked for the step, rather than a button in the reader.
   */
  const step = (delta: number, repeat = false, byKey = false) => {
    if (repeat && route.thread) setSkimming(true)
    if (
      route.thread &&
      delta > 0 &&
      conversations.at(-1)?.id === route.thread &&
      conversations.at(-1)?.accountId === route.threadAccount &&
      mail.hasNextPage
    ) {
      void mail
        .fetchNextPage()
        .then((result) => {
          const next = result.data?.pages
            .flatMap((p) => p.items)
            .find((c) => !conversations.some((old) => old.key === c.key))
          if (next) {
            if (byKey) noteFirstKey('move')
            open(next)
          }
        })
        .catch((e) => fail(e))
      return
    }
    const current = conversations.findIndex((c) =>
      route.thread
        ? c.id === route.thread && c.accountId === route.threadAccount
        : c.key === focused,
    )
    const target = stepIndex(conversations.length, current, delta)
    const next = conversations[target]
    if (next) {
      // A key pressed at the end of the list goes nowhere, and has taught nothing.
      if (byKey && target !== current) noteFirstKey('move')
      if (route.thread) open(next)
      else {
        setFocused(next.key)
        listHandle.current?.scrollToConversation(next.key)
      }
    }
  }
  const toggle = (key: string, range = false) => {
    setAllMatching(false)
    setSelected((previous) =>
      selectConversation(
        conversations.map((c) => c.key),
        allMatching ? new Set(conversations.map((c) => c.key)) : previous,
        key,
        range ? selectionAnchor.current : undefined,
      ),
    )
    if (!range || !selectionAnchor.current) selectionAnchor.current = key
  }
  const toggleDraft = (key: string, range = false) => {
    setDraftSelected((previous) =>
      selectConversation(
        draftItems.filter(deletable).map((item) => item.key),
        previous,
        key,
        range ? draftAnchor.current : undefined,
      ),
    )
    if (!range || !draftAnchor.current) draftAnchor.current = key
  }
  const openDraft = async (item: DraftItem) => {
    if (item.kind === 'local' && item.draft.status === 'sending') {
      notify(
        '“' +
          (item.draft.subject || 'No subject') +
          '” is about to be sent. Undo it from its notification to make changes.',
        'info',
      )
      return
    }
    if (item.kind === 'local') return setComposer(item.draft)
    try {
      const draft = await api.resumeDraft(item.message.accountId, item.message.id)
      await localSaveDraft(draft)
      setComposer(draft)
    } catch (e) {
      fail(e)
    }
  }
  const commitDiscard = async (items: DraftItem[]) => {
    const failures: string[] = []
    const failedKeys: string[] = []
    for (const item of items) {
      try {
        if (item.kind === 'server')
          await api.deleteServerDraft(item.message.accountId, item.message.id)
        else {
          await api.deleteDraft(item.draft.id)
          await localDeleteDraft(item.draft.id)
        }
      } catch (e) {
        failures.push(friendlyError(e))
        failedKeys.push(...discardKeys(item))
      }
    }
    await refresh()
    setDiscarding((current) => {
      const next = new Set(current)
      for (const key of failedKeys) next.delete(key)
      return next
    })
    if (failures.length)
      notify(
        (failures.length > 1 ? failures.length + ' drafts' : 'A draft') +
          ' could not be deleted · ' +
          failures[0],
        'error',
      )
  }
  /** A draft filed in the open conversation, preferring the local copy the composer edits. */
  const threadDraft = (message: Message): DraftItem => {
    const local = drafts.data?.find(
      (d) => d.accountId === message.accountId && d.serverId === message.id,
    )
    return local
      ? { kind: 'local', key: 'local:' + local.id, draft: local }
      : { kind: 'server', key: 'server:' + scopeKey(message.accountId, message.id), message }
  }
  const discardDrafts = (keys: Iterable<string>) => {
    const chosen = new Set(keys)
    discardDraftItems(draftItems.filter((item) => chosen.has(item.key)))
  }
  const discardDraftItems = (candidates: DraftItem[]) => {
    const items = candidates.filter(deletable)
    if (!items.length) return
    setDiscarding((current) => new Set([...current, ...items.flatMap(discardKeys)]))
    setDraftSelected(new Set())
    // The deletion waits for its own toast: it is committed when the toast leaves, and undoing
    // replaces the toast in place, which drops the commit.
    const id = toasts.show({
      text: items.length > 1 ? items.length + ' drafts deleted' : 'Draft deleted',
      onUndo: () => {
        setDiscarding((current) => {
          const next = new Set(current)
          for (const item of items) for (const key of discardKeys(item)) next.delete(key)
          return next
        })
        toasts.show({ text: items.length > 1 ? 'Drafts restored' : 'Draft restored' }, id)
      },
      onClose: () => void commitDiscard(items),
    })
  }
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: light)')
    const apply = () =>
      (document.documentElement.dataset.theme =
        settings.theme === 'system' ? (media.matches ? 'light' : 'dark') : settings.theme)
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [settings.theme])
  useEffect(() => {
    localStorage.setItem('sidebar-collapsed', String(collapsed))
  }, [collapsed])
  useEffect(() => {
    setSearch(route.q || '')
  }, [route.q])
  useEffect(() => {
    const unread = mailboxCounts.unread
    document.title =
      (route.thread && thread.data?.at(-1)?.subject
        ? thread.data.at(-1)!.subject + ' · '
        : route.q
          ? 'Search · '
          : homeActive
            ? 'Home · '
            : '') +
      (unread ? 'Inbox (' + unread.toLocaleString() + ') · ' : '') +
      'inlark'
  }, [route.thread, route.q, thread.data, mailboxCounts.unread, homeActive])
  useEffect(() => {
    // Reopen where you left off: the same view, account and folder (not a stale conversation).
    try {
      localStorage.setItem(
        'last-location',
        JSON.stringify({ view: route.view, account: route.account, folder: route.folder }),
      )
    } catch {
      /* Remembering the location is a convenience only. */
    }
  }, [route.view, route.account, route.folder])
  useEffect(() => {
    const key = route.threadAccount + ':' + route.thread
    if (
      route.thread &&
      thread.data &&
      !skimming &&
      readerAccount?.status === 'connected' &&
      lastRead.current !== key
    ) {
      lastRead.current = key
      if (thread.data.some((m) => !m.keywords.$seen)) {
        const target = { accountId: readerAccount.id, threadId: route.thread }
        // In turn with the user's actions, which it must not overtake or undo. The service reports
        // the change, which reloads the list.
        void inOrder(() => api.mutate({ targets: [target], action: 'read' })).catch((e) => fail(e))
      }
    }
  }, [route.thread, route.threadAccount, thread.data, readerAccount?.status, skimming])
  useEffect(() => {
    const unsubscribe = api.onEvent((event) => {
      if (event.type === 'encryption') {
        if (event.locked) setComposer(undefined)
        void clearDecryptedCache().then(() => refresh())
        void queryClient.invalidateQueries({ queryKey: ['drafts'] })
        void queryClient.invalidateQueries({ queryKey: ['encryption'] })
      }
      if (event.type === 'changed') void refresh()
      if (event.type === 'accounts') {
        queryClient.setQueryData<Bootstrap>(
          ['bootstrap'],
          (old) => old && { ...old, accounts: event.accounts },
        )
        void refresh()
      }
      if (event.type === 'mailto') onMailto(event.url)
      if (event.type === 'open')
        go({ thread: event.threadId, threadAccount: event.accountId }, false)
      if (event.type === 'progress')
        setProgress(event.completed.toLocaleString() + ' of ' + event.total.toLocaleString())
      if (event.type === 'submissions')
        // A pushed list is newer than any fetch still in flight, so that fetch must not win.
        void queryClient
          .cancelQueries({ queryKey: ['submissions'] })
          .then(() =>
            queryClient.setQueryData<SubmissionSummary[]>(['submissions'], event.submissions),
          )
      if (event.type === 'update') setUpdateStatus(event.status)
    })
    if (boot.data) {
      void api
        .updateStatus()
        .then(setUpdateStatus)
        .catch(() => {})
      void api.ready().catch((e) => fail(e))
    }
    return unsubscribe
  }, [accounts, queryId, !!boot.data])
  useEffect(() => {
    if (accounts.length && pendingMailto.current) {
      const url = pendingMailto.current
      pendingMailto.current = undefined
      setSettingsOpen(false)
      onMailto(url)
    }
  }, [accounts.length])
  useEffect(() => {
    // A held key stops skimming when any key is released or the window loses focus.
    if (!skimming) return
    const stop = () => setSkimming(false)
    window.addEventListener('keyup', stop)
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('keyup', stop)
      window.removeEventListener('blur', stop)
    }
  }, [skimming])
  const nearby = useMemo(() => {
    if (!route.thread || skimming) return []
    const index = conversations.findIndex(
      (c) => c.id === route.thread && c.accountId === route.threadAccount,
    )
    return [conversations[index - 1], conversations[index + 1]].filter(
      (c) => !!c && accounts.some((a) => a.id === c.accountId && a.status === 'connected'),
    )
  }, [route.thread, route.threadAccount, conversations, skimming, accounts])
  // Neighbors load ahead when they change, not again each time the list reloads.
  const nearbyKey = nearby.map((c) => c.key).join(' ')
  useEffect(() => {
    for (const c of nearby)
      void queryClient.prefetchQuery({
        queryKey: ['thread', c.accountId, c.id],
        queryFn: () => api.conversation(c.accountId, c.id, true),
        staleTime: 60_000,
      })
  }, [nearbyKey])
  /** Undoes one toast's action, reporting the outcome in that same toast. */
  const undo = async (target: LiveToast) => {
    if (target.onUndo) {
      target.onUndo()
      // A local undo usually reports itself; either way, it can't be undone twice.
      if (toasts.get(target.id) === target) toasts.show({ text: 'Undone.' }, target.id)
      return
    }
    toasts.show({ text: 'Undoing…', tone: 'progress' }, target.id)
    try {
      const result = await inOrder(() => api.undo(target.undoId!))
      toasts.show(
        result.failures.length ? { text: result.failures[0], tone: 'error' } : { text: 'Undone.' },
        target.id,
      )
      await refresh()
    } catch (e) {
      toasts.show({ text: friendlyError(e), tone: 'error' }, target.id)
    }
  }
  useEffect(() => {
    toasts.undoHandler = (target) => void undo(target)
  })
  /** `addAccount` goes straight to connecting another account. */
  const openSettings = (tab = 'general', addAccount = false) => {
    setSettingsTab(tab)
    setAddingAccount(addAccount)
    setSettingsOpen(true)
  }
  useEffect(() => {
    if (paletteOpen) noteFirstKey('commands')
  }, [paletteOpen])
  useEffect(() => {
    if (!arriving) return
    const timer = window.setTimeout(() => setArriving(false), 700)
    return () => window.clearTimeout(timer)
  }, [arriving])
  const focusSearch = () => {
    setSearch(route.q || '')
    setSearchOpen(true)
  }
  const latest = thread.data && replyTarget(thread.data)
  // The newest mailing-list message carries the sender's current unsubscribe address.
  const listMessage = thread.data && [...thread.data].reverse().find((m) => m.unsubscribe)
  const listKey = listMessage && scopeKey(listMessage.accountId, listMessage.id)
  const unsubscribeState: UnsubscribeState | undefined = listKey
    ? unsubscribes.get(listKey) || 'available'
    : undefined
  const unsubscribe = async () => {
    if (!listMessage || !listKey || unsubscribes.has(listKey)) return
    const mark = (state?: 'pending' | 'done') =>
      setUnsubscribes((current) => {
        const next = new Map(current)
        if (state) next.set(listKey, state)
        else next.delete(listKey)
        return next
      })
    const sender = listMessage.from[0]?.name || listMessage.from[0]?.email || 'this mailing list'
    mark('pending')
    try {
      const result = await api.unsubscribe(listMessage.accountId, listMessage.id)
      if (result.kind === 'done') {
        mark('done')
        notify('Unsubscribed from ' + sender)
        return
      }
      mark()
      if (result.kind === 'mailto' && result.url) onMailto(result.url)
      else notify('Finish unsubscribing in your browser', 'info')
    } catch (error) {
      mark()
      fail(error)
    }
  }
  const toggleStar = () =>
    void act(
      (
        route.thread
          ? threadMessages?.some((m) => m.keywords.$flagged)
          : conversations.find((c) => c.key === focused)?.starred
      )
        ? 'unstar'
        : 'star',
    )
  const hasTarget = !!route.thread || (!homeActive && (!!selected.size || !!focused))
  /** Opens a conversation the user picked, as opposed to one the reader moved on to by itself. */
  const openChosen = (c: Conversation) => {
    noteFirstKey('open')
    open(c)
  }
  const openFocused = () => {
    const c = conversations.find((c) => c.key === focused) || conversations[0]
    if (c && !route.thread) openChosen(c)
  }
  // In Drafts, the trash keys delete the selected drafts rather than moving conversations.
  const trashKey = () => (view === 'drafts' ? discardDrafts(draftSelected) : void act('trash'))
  const canTrash = !blocked && (view === 'drafts' ? !!draftSelected.size : hasTarget)
  const canAct = !blocked && hasTarget
  const inList = !blocked && !route.thread && !homeActive
  const inThread = !blocked && !!route.thread && !!latest
  const inMailList = inList && view !== 'drafts'
  const toggleUnread = () =>
    setFilters((current) => ({ ...current, unread: current.unread ? undefined : true }))
  const toggleDensity = () =>
    setDensity((current) => (current === 'compact' ? 'comfortable' : 'compact'))
  const createFolder = () => setFolderDialog({ operation: 'create', accountId: route.account })
  // The open conversation's newest code or link once its bodies are read, else the row's.
  const readerAuth =
    route.thread && thread.data && !thread.isPlaceholderData
      ? [...thread.data].reverse().find((m) => m.authCandidate && !isDraft(m))
      : undefined
  const authRow = route.thread ? listed : conversations.find((c) => c.key === focused)
  const authTarget: { candidate: AuthValue; key: string } | undefined = readerAuth
    ? { candidate: readerAuth.authCandidate!, key: authKey(readerAuth.accountId, readerAuth.id) }
    : !(route.thread && thread.data && !thread.isPlaceholderData) && authRow?.auth?.candidate
      ? {
          candidate: authRow.auth.candidate,
          key: authKey(authRow.accountId, authRow.auth.messageId),
        }
      : undefined
  const applyAuth = async (candidate: AuthValue, key: string) => {
    if (await runAuth(candidate, key)) return
    notify(
      candidate.type === 'code'
        ? 'Couldn’t copy the code. Open the email to copy it manually.'
        : 'Couldn’t open this link.',
      'error',
    )
  }
  const authFromRow = (c: Conversation) => {
    if (c.auth?.candidate) void applyAuth(c.auth.candidate, authKey(c.accountId, c.auth.messageId))
  }
  const colorSwitch = useColorSwitch()
  useShortcutHandlers(
    shortcuts.bindings,
    {
      commandMenu: {
        run: () => setPaletteOpen((p) => !p),
        enabled: !composer,
        ignoreInputs: ignoreInputsForCommand,
      },
      settings: { run: () => openSettings(), ignoreInputs: ignoreInputsForCommand },
      toggleSidebar: { run: () => setCollapsed((c) => !c) },
      compose: { run: () => void compose() },
      search: { run: focusSearch, ignoreInputs: ignoreInputsForCommand },
      refresh: {
        run: () => void refresh(),
        enabled: true,
        // F5 must refresh mail instead of reloading the app even when search has focus.
        // Keep custom letter bindings quiet while typing; modifier chords remain available.
        ignoreInputs: (binding) =>
          !binding.every((chord) =>
            /(^|\+)(Mod|Ctrl|Control|Meta|Alt)\+|^(Shift\+)?F\d+$/.test(chord),
          ),
      },
      filter: { run: () => setFilterOpen(true), enabled: inMailList },
      toggleUnread: { run: toggleUnread, enabled: inMailList },
      toggleDensity: { run: toggleDensity, enabled: inMailList },
      createFolder: { run: createFolder, enabled: !blocked && !!accounts.length },
      next: { run: (event) => step(1, event?.repeat, true), enabled: inList || inThread },
      previous: { run: (event) => step(-1, event?.repeat, true), enabled: inList || inThread },
      open: { run: openFocused, enabled: inList },
      authAction: {
        run: () => authTarget && void applyAuth(authTarget.candidate, authTarget.key),
        enabled: !blocked && !!authTarget && (inList || inThread),
      },
      back: {
        ignoreInputs: (binding) => !sameBinding(binding, ['Escape']),
        run: () => {
          if (route.thread) back()
          else if (draftSelected.size) setDraftSelected(new Set())
          else if (selected.size || allMatching) {
            setSelected(new Set())
            setAllMatching(false)
          } else if (searchOpen || route.q) {
            setSearch('')
            setSearchOpen(false)
            if (route.q) go({ q: undefined }, false)
          }
        },
      },
      select: {
        run: () => {
          if (focused) toggle(focused)
        },
        enabled: inList,
      },
      selectRange: {
        run: () => {
          if (focused) toggle(focused, true)
        },
        enabled: inList,
      },
      selectAll: {
        run: () => {
          if (view === 'drafts')
            return setDraftSelected(new Set(draftItems.filter(deletable).map((item) => item.key)))
          setSelected(new Set(conversations.map((c) => c.key)))
          setAllMatching(false)
        },
        enabled: inList,
      },
      // Each action can be taken without waiting for the last, so a held key does its action once,
      // not once for every conversation that slides into place.
      archive: { run: () => void act('archive'), enabled: canAct, ignoreRepeat: true },
      trash: { run: trashKey, enabled: canTrash, ignoreRepeat: true },
      spam: { run: () => void act('spam'), enabled: canAct, ignoreRepeat: true },
      notSpam: {
        run: () => void act('notSpam'),
        enabled: canAct && view !== 'drafts',
        ignoreRepeat: true,
      },
      restore: {
        run: () => void act('restore'),
        enabled: canAct && view !== 'drafts',
        ignoreRepeat: true,
      },
      shortcuts: { run: () => setHelp(true) },
      unread: { run: () => void act('unread'), enabled: canAct, ignoreRepeat: true },
      read: { run: () => void act('read'), enabled: canAct, ignoreRepeat: true },
      star: { run: toggleStar, enabled: canAct, ignoreRepeat: true },
      move: { run: () => openMove(targets()), enabled: canAct && !allMatching },
      undo: { run: () => toasts.undo(), enabled: !blocked && !!undoTarget, ignoreRepeat: true },
      reply: { run: () => latest && void compose(latest), enabled: inThread },
      replyAll: { run: () => latest && void compose(latest, 'replyAll'), enabled: inThread },
      forward: { run: () => latest && void compose(latest, 'forward'), enabled: inThread },
      unsubscribe: {
        run: () => void unsubscribe(),
        enabled: !blocked && unsubscribeState === 'available',
      },
      messageColors: { run: () => colorSwitch?.toggle(), enabled: inThread && !!colorSwitch },
      goInbox: { run: () => go({ view: 'inbox' }) },
      goStarred: { run: () => go({ view: 'starred' }) },
      goSent: { run: () => go({ view: 'sent' }) },
      goDrafts: { run: () => go({ view: 'drafts' }) },
      goArchive: { run: () => go({ view: 'archive' }) },
      goSpam: { run: () => go({ view: 'junk' }) },
      goTrash: { run: () => go({ view: 'trash' }) },
      goAll: { run: () => go({ view: 'all' }) },
    },
    !blocked,
  )
  const suggestions = useMemo(() => {
    // People you hear from most come first; your own addresses never appear.
    const own = new Set(accounts.map((a) => a.email.toLowerCase()))
    const seen = new Map<string, { address: Address; count: number }>()
    for (const c of conversations)
      for (const m of c.messages)
        for (const address of [...m.from, ...m.to, ...m.cc]) {
          const key = address.email.toLowerCase()
          if (own.has(key)) continue
          const entry = seen.get(key)
          if (entry) {
            entry.count++
            if (!entry.address.name && address.name) entry.address = address
          } else seen.set(key, { address, count: 1 })
        }
    return [...seen.values()].sort((a, b) => b.count - a.count).map((entry) => entry.address)
  }, [conversations, accounts])
  const savePreferences = async (patch: Partial<typeof settings>) => {
    try {
      // The latest settings, in case this runs from a toast after other settings changed.
      const latest = queryClient.getQueryData<Bootstrap>(['bootstrap'])?.settings ?? settings
      const next = await api.settings({ ...latest, ...patch })
      queryClient.setQueryData<Bootstrap>(['bootstrap'], (old) => old && { ...old, settings: next })
      return true
    } catch (e) {
      fail(e)
      return false
    }
  }
  /**
   * Switching an email back to its white background now and then is expected. The third time it
   * happens with dark colours as the default, inlark asks once whether white should be the default.
   */
  const switchedToLight = () => {
    if (defaultColors(settings) !== 'dark' || !countLightSwitch()) return
    let id = 0
    const question: ToastInput = {
      text: 'Prefer light backgrounds for emails?',
      tone: 'info',
      sticky: true,
      action: { label: 'Make default', run: () => void makeDefault() },
    }
    // Each step is confirmed only once it's saved. A failed save brings back the step before,
    // so it can be tried again.
    const makeDefault = async () => {
      const previous = queryClient.getQueryData<Bootstrap>(['bootstrap'])?.settings.messageColors
      toasts.show({ text: 'Saving…', tone: 'progress' }, id)
      if (!(await savePreferences({ messageColors: 'light' })))
        return void toasts.show(question, id)
      // A new default applies to every email again, like changing it in Settings.
      clearColorOverrides()
      const confirmation: ToastInput = {
        text: 'Emails now use a light background.',
        onUndo: () => void restore(),
      }
      const restore = async () => {
        toasts.show({ text: 'Undoing…', tone: 'progress' }, id)
        if (!(await savePreferences({ messageColors: previous })))
          return void toasts.show(confirmation, id)
        clearColorOverrides()
        toasts.show({ text: 'Undone.' }, id)
      }
      toasts.show(confirmation, id)
    }
    id = toasts.show(question)
  }
  const title = homeActive
    ? 'Home'
    : currentFolder?.name || views.find((v) => v.id === view)?.title || 'All mail'
  const location: MailLocation = { view, account: route.account, folder: route.folder }
  // Named in the search field and when nothing matches, so the scope is never a surprise.
  const narrowed = !!route.folder || view !== 'all'
  const searchName = homeActive ? 'mail' : narrowed ? title : 'all mail'
  const wider = widerLocation(location, accounts.length)
  const searchWider = () => {
    if (!wider) return
    setDraftSelected(new Set())
    go({ view: wider.location.view, account: wider.location.account, folder: undefined }, false)
  }
  const filterLocations = locationOptions({
    location,
    views,
    accounts,
    boxesByAccount: mailboxCounts.boxesByAccount,
    currentLabel: title,
  })
  const commandTarget =
    view !== 'drafts' && (route.thread || (!homeActive && (selected.size || focused)))
  const commands: Command[] = [
    ...heldSends.held.map((send) => ({
      id: 'send-now:' + send.draftId,
      group: 'Suggested',
      label: 'Send “' + (send.subject || 'No subject') + '” now',
      icon: Send,
      run: () => heldSends.sendNow(send),
    })),
    ...(undoTarget
      ? [
          {
            id: 'undo',
            group: 'Suggested',
            label: 'Undo “' + undoTarget.text + '”',
            icon: Undo2,
            key: keys('undo'),
            run: () => toasts.undo(undoTarget),
          },
        ]
      : []),
    ...(authTarget
      ? [
          {
            id: 'auth-action',
            group: 'Suggested',
            label: authCommandLabel(authTarget.candidate),
            description:
              authTarget.candidate.type === 'code'
                ? authTarget.candidate.value
                : 'Opens ' + linkHost(authTarget.candidate.value),
            icon: authTarget.candidate.type === 'code' ? Copy : ExternalLink,
            key: keys('authAction'),
            keywords: 'otp 2fa one-time password login sign in verify confirm reset link code',
            run: () => void applyAuth(authTarget.candidate, authTarget.key),
          },
        ]
      : []),
    ...conversationCommands({
      active: !!commandTarget,
      allMatching,
      message: latest,
      inThread: !!route.thread,
      selectionCount: selected.size,
      colorSwitch,
      unsubscribeState,
      keys,
      unavailable,
      act,
      move: () => openMove(targets()),
      compose,
      toggleStar,
      unsubscribe,
    }),
    {
      id: 'compose',
      group: 'Mail',
      label: 'Compose a message',
      icon: PenLine,
      key: keys('compose'),
      keywords: 'new write email',
      run: () => void compose(),
    },
    {
      id: 'search-mail',
      group: 'Mail',
      label: 'Search ' + searchName,
      icon: Search,
      key: keys('search'),
      keywords: 'find mail',
      run: focusSearch,
    },
    {
      id: 'refresh',
      group: 'Mail',
      label: 'Check for new mail',
      icon: RefreshCw,
      key: keys('refresh'),
      keywords: 'refresh sync reload',
      run: () => void refresh(),
    },
    ...(view !== 'drafts' && !route.thread && !homeActive
      ? [
          {
            id: 'filter',
            group: 'Mail',
            label: 'Filter conversations…',
            icon: SlidersHorizontal,
            key: keys('filter'),
            run: () => setFilterOpen(true),
          },
          {
            id: 'unread-view',
            group: 'Mail',
            label: filters.unread ? 'Show all messages' : 'Show only unread messages',
            icon: Mail,
            key: keys('toggleUnread'),
            keywords: 'filter',
            run: toggleUnread,
          },
        ]
      : []),
    ...navigationCommands({
      destinations: views,
      accounts,
      account,
      mailboxes: boxes.data ?? [],
      keys,
      go,
      createFolder,
    }),
    ...preferenceCommands({
      settings,
      density,
      collapsed,
      vault: encryption.data?.vault,
      hasAccounts: !!accounts.length,
      keys,
      savePreferences,
      toggleDensity,
      toggleSidebar: () => setCollapsed(!collapsed),
      openSettings,
      lockKeys: () => {
        void lockVault()
          .then(() => notify('Encryption keys locked.'))
          .catch((error) => fail(error))
      },
      unlockKeys: () => void unlock(),
      showShortcuts: () => setHelp(true),
      learnShortcuts: () => {
        setCollapsed(false)
        updateFirstKeys(restartFirstKeys)
      },
      support: () => void openSupportPage(),
    }),
  ]
  const activeIndex = conversations.findIndex(
    (c) => c.id === route.thread && c.accountId === route.threadAccount,
  )
  const hasFilters = Object.values(filters).some(Boolean)
  // The Unread tab is a filter too, but an empty Unread list isn't a failed search.
  const hasSearchFilters = Object.entries(filters).some(([key, value]) => key !== 'unread' && value)
  /** Nothing is listed yet only because a first sync hasn't reached this view. */
  const arrivingMail =
    !conversations.length &&
    !mail.isLoading &&
    incomplete.length > 0 &&
    !route.q &&
    !hasFilters &&
    view !== 'drafts'
  const filterLabels: Record<string, string> = {
    from: 'From',
    to: 'To',
    subject: 'Subject',
    after: 'After',
    before: 'Before',
    hasAttachment: 'Has attachments',
  }
  const filterChips = Object.entries(filters).filter(([key, value]) => key !== 'unread' && value)
  // Picked days are stored as UTC midnight; reading them in UTC keeps the day that was chosen.
  const chipDate = (value: string) =>
    new Date(value).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    })
  const selectedCount = allMatching ? total : selected.size
  const selectedConversations = conversations.filter((c) => selected.has(c.key))
  const selectionStarred =
    !allMatching && !!selectedConversations.length && selectedConversations.every((c) => c.starred)
  const changeFolder = async (name: string) => {
    if (!folderDialog) return
    const accountId = folderDialog.accountId || folderDialog.folder?.accountId || folderAccountId
    try {
      await api.folder({
        accountId,
        operation: folderDialog.operation,
        id: folderDialog.folder?.id,
        name,
      })
      setFolderDialog(undefined)
      await refresh()
      if (
        folderDialog.operation === 'delete' &&
        route.account === accountId &&
        route.folder === folderDialog.folder?.id
      )
        go({ view: 'inbox', account: accountId })
      notify(
        'Folder ' +
          (folderDialog.operation === 'create'
            ? 'created'
            : folderDialog.operation === 'rename'
              ? 'renamed'
              : 'deleted') +
          '.',
      )
    } catch (e) {
      fail(e)
    }
  }
  /**
   * Toasts and dialogs, which the welcome screen needs as much as the mailbox does. The key keeps
   * them mounted when one gives way to the other, so an open dialog or a toast isn't lost.
   */
  const workspaceContext = useContextMenuTrigger(
    [
      {
        label: 'Compose message',
        icon: <SquarePen size={14} />,
        disabled: blocked,
        onSelect: () => compose(),
      },
      {
        label: 'Search mail',
        icon: <Search size={14} />,
        disabled: blocked,
        onSelect: () => setPaletteOpen(true),
      },
      {
        label: 'Refresh mail',
        icon: <RefreshCw size={14} />,
        disabled: busy,
        onSelect: () => refresh(),
      },
      { label: 'Settings…', disabled: blocked, onSelect: () => openSettings() },
    ],
    'Workspace actions',
  )
  const overlays = (
    <Fragment key="overlays">
      <Toaster />
      <AuthAnnouncer />
      <Suspense fallback={<ProgressToast text="Opening…" />}>
        {composer && (
          <Composer
            key={composer.id}
            initial={composer}
            suggestions={suggestions}
            accounts={accounts}
            settings={settings}
            onClose={() => setComposer(undefined)}
            onOpenAccounts={() => openSettings('accounts')}
            onOpenEncryption={() => openSettings('encryption')}
            notify={notify}
            onSaved={() => void queryClient.invalidateQueries({ queryKey: ['drafts'] })}
          />
        )}
        {settingsOpen && (
          <SettingsPanel
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            bootstrap={bootstrap}
            onChange={(settings) =>
              queryClient.setQueryData(['bootstrap'], { ...bootstrap, settings })
            }
            notify={notify}
            initialTab={settingsTab}
            addAccount={addingAccount}
          />
        )}
      </Suspense>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSearch={(q) => {
          setSearchOpen(false)
          go({ q, view: 'all' })
        }}
        commands={commands}
      />
      <MailSearchModal
        open={searchOpen}
        onOpenChange={setSearchOpen}
        value={search}
        onChange={setSearch}
        placeholder={'Search ' + searchName}
        scope={homeActive ? 'All mail' : title}
        onSubmit={() => {
          setSearchOpen(false)
          go(
            {
              ...(homeActive ? { view: 'all' } : {}),
              q: search.trim() || undefined,
              thread: undefined,
              threadAccount: undefined,
            },
            false,
          )
        }}
      />
      <ShortcutDialog open={help} onClose={() => setHelp(false)} />
      {unlockDialog}
      <FilterDialog
        key={filterOpen ? 'filter-open' : 'filter-closed'}
        open={filterOpen}
        filters={filters}
        location={filterLocations.value}
        locations={filterLocations.options}
        onClose={() => setFilterOpen(false)}
        onApply={(next, place) => {
          setFilters(next)
          setFilterOpen(false)
          // Picking a folder moves the list there, so clearing the search later stays in it.
          if (
            place.view !== view ||
            place.account !== route.account ||
            place.folder !== route.folder
          )
            go({ view: place.view, account: place.account, folder: place.folder }, false)
        }}
      />
      <FolderDialog
        key={
          folderDialog
            ? 'folder-' + folderDialog.operation + ':' + (folderDialog.folder?.id || '')
            : 'folder-closed'
        }
        dialog={folderDialog}
        onClose={() => setFolderDialog(undefined)}
        onSave={(name) => void changeFolder(name)}
      />
      <MoveDialog
        targets={moveTargets}
        accounts={accounts}
        onClose={() => setMoveTargets(undefined)}
        onMove={(id) => {
          void act('move', moveTargets, id)
          setMoveTargets(undefined)
        }}
      />
      <ConfirmActionDialog
        action={confirmAction}
        count={confirmTargets.current?.length ?? (allMatching ? total : targets().length)}
        onClose={() => setConfirmAction(undefined)}
        onConfirm={(action) => {
          setConfirmAction(undefined)
          void act(action, confirmTargets.current, undefined, true)
        }}
      />
    </Fragment>
  )
  if (firstRun)
    return (
      <div className="app-shell flex h-full min-w-0 bg-sidebar">
        {boot.data ? (
          <Welcome
            bootstrap={bootstrap}
            onTheme={(theme) => void savePreferences({ theme })}
            onSettings={() => openSettings()}
          />
        ) : (
          // Starting usually takes no time at all; only a slow start is worth mentioning.
          <div className="flex-1 flex animate-[fade-in_300ms_ease-out_500ms_both]">
            <EmptyState icon={Mail} title="Starting inlark">
              <Spinner />
            </EmptyState>
          </div>
        )}
        {overlays}
      </div>
    )
  return (
    <div
      {...workspaceContext}
      className={cn(
        'app-shell flex h-full min-w-0 pt-[max(8px,var(--titlebar-height))] pb-2 pr-2 pl-0 bg-sidebar',
        '[--row-height:64px] [--rail:224px]',
        '[&.sidebar-collapsed]:[--rail:64px] [&.density-compact]:[--row-height:44px]',
        'max-[1100px]:[&:not(.sidebar-collapsed)]:[--rail:204px] max-[700px]:[&:not(.sidebar-collapsed)]:[--rail:188px]',
        collapsed && 'sidebar-collapsed',
        'density-' + density,
        // The window the welcome screen gives way to settles in instead of snapping into place.
        arriving &&
          '[&>.sidebar]:animate-[fade-in_480ms_ease-out_both] [&>.main-content]:animate-[rise-in_520ms_cubic-bezier(0.2,0.8,0.2,1)_both]',
      )}
    >
      <Sidebar
        accounts={accounts}
        boxesByAccount={mailboxCounts.boxesByAccount}
        route={route}
        view={view}
        homeActive={homeActive}
        onHome={() => go({ view: 'home' })}
        draftCount={drafts.data?.filter((d) => !discarding.has('local:' + d.id)).length || 0}
        hasServerDrafts={mailboxCounts.drafts > 0}
        sendingIssues={pendingSends.length}
        unreadCount={mailboxCounts.unread}
        accountUnread={mailboxCounts.byAccount}
        collapsed={collapsed}
        onToggleCollapsed={() => setCollapsed(!collapsed)}
        onSearch={() => setPaletteOpen(true)}
        onCompose={() => void compose()}
        onNavigate={go}
        onSettings={(tab) =>
          tab === 'addAccount' ? openSettings('accounts', true) : openSettings(tab)
        }
        onShortcuts={() => setHelp(true)}
        onFolderAction={(operation, accountId, folder) =>
          setFolderDialog({ operation, accountId, folder })
        }
      />
      <main
        className={cn(
          'main-content @container/mail shadow-[0_2px_8px_#0000000a] relative flex-1 min-w-0 flex flex-col bg-background border border-solid border-border-strong rounded-xl overflow-hidden',
          inboxStyle === 'notched' && 'inbox-notched',
        )}
      >
        <UpdateNotice status={updateStatus} />
        {!boot.data && !boot.isError ? (
          <MailListLoading label="Opening your inbox" conversations />
        ) : !boot.data ? (
          <EmptyState
            icon={Mail}
            title={boot.isError ? 'inlark couldn’t start' : 'Starting inlark'}
            description={boot.isError ? friendlyError(boot.error) : undefined}
          >
            {!boot.isError && <Spinner />}
          </EmptyState>
        ) : route.thread && readerAccount ? (
          thread.data ? (
            <Reader
              key={scopeKey(readerAccount.id, route.thread!)}
              messages={(threadMessages || thread.data).filter(
                (m) => !discarding.has('server:' + scopeKey(m.accountId, m.id)),
              )}
              view={view}
              backLabel={title}
              busy={busy}
              account={readerAccount}
              settings={settings}
              onBack={back}
              onPrevious={activeIndex > 0 ? () => step(-1) : undefined}
              onNext={
                activeIndex >= 0 &&
                (activeIndex < conversations.length - 1 || mail.hasNextPage) &&
                !mail.isFetchingNextPage
                  ? () => step(1)
                  : undefined
              }
              position={activeIndex >= 0 ? activeIndex + 1 + ' of ' + total.toLocaleString() : ''}
              loading={thread.isPlaceholderData}
              onAction={(action) => void act(action)}
              onMove={() => openMove(targets())}
              onReply={(message, kind) => void compose(message, kind)}
              onEditDraft={(message) => void openDraft(threadDraft(message))}
              onDiscardDraft={(message) => {
                const item = threadDraft(message)
                if (deletable(item)) discardDraftItems([item])
                else notify('Check this message’s delivery status before deleting the draft.')
              }}
              notify={notify}
              onMailto={onMailto}
              unsubscribe={unsubscribeState}
              onUnsubscribe={() => void unsubscribe()}
              onUnlock={() => void unlock()}
              onOpenEncryption={() => openSettings('encryption')}
              onSwitchedToLight={switchedToLight}
            />
          ) : thread.isError ? (
            <EmptyState
              icon={WifiOff}
              title="This conversation is unavailable"
              description={friendlyError(thread.error)}
            >
              <div className="empty-actions flex flex-wrap justify-center gap-2">
                {thread.isError && (
                  <Button disabled={thread.isFetching} onClick={() => void thread.refetch()}>
                    Try again
                  </Button>
                )}
                <Button onClick={back}>Back to {title.toLowerCase()}</Button>
              </div>
            </EmptyState>
          ) : (
            <div className="p-6">
              <MessageLoading />
            </div>
          )
        ) : homeActive ? (
          <Home
            scope={account?.name || 'All accounts'}
            messageMenu={(message) => {
              const conversation = conversations.find((item) => item.key === message.id)
              if (!conversation) return []
              const chosen = [{ accountId: conversation.accountId, threadId: conversation.id }]
              return conversationMenu({
                account: accounts.find((item) => item.id === conversation.accountId),
                view: 'inbox',
                unread: conversation.unread,
                starred: conversation.starred,
                busy,
                subject: conversation.subject,
                sender: conversation.from[0]?.email,
                onOpen: () => openChosen(conversation),
                onAction: (action) => void act(action, chosen),
                onMove: () => openMove(chosen),
              })
            }}
            messages={conversations.map((conversation) => ({
              id: conversation.key,
              threadId: conversation.id,
              subject: conversation.subject,
              from: conversation.from,
              preview: conversation.messages.some((message) => message.security?.encrypted)
                ? 'Encrypted message'
                : conversation.preview,
              receivedAt: conversation.receivedAt,
              hasAttachment: conversation.hasAttachment,
              keywords: { $seen: !conversation.unread, $flagged: conversation.starred },
              accountName: accounts.find((item) => item.id === conversation.accountId)?.name,
            }))}
            unreadCount={
              account
                ? mailboxCounts.readyByAccount[account.id]
                  ? mailboxCounts.byAccount[account.id]
                  : undefined
                : accounts.every((item) => mailboxCounts.readyByAccount[item.id])
                  ? mailboxCounts.unread
                  : undefined
            }
            loading={mail.isLoading}
            refreshing={mail.isFetching}
            error={
              mail.isError
                ? friendlyError(mail.error)
                : mail.data?.pages.some((page) => page.failedAccounts.length)
                  ? 'Some accounts are unavailable. Showing mail from connected accounts.'
                  : mailboxCounts.failed
                    ? 'Inbox totals could not be refreshed. Showing your available recent mail.'
                    : undefined
            }
            onOpen={(id) => {
              const conversation = conversations.find((item) => item.key === id)
              if (conversation) openChosen(conversation)
            }}
            onInbox={() => go({ view: 'inbox', account: route.account })}
            onRefresh={() => void refresh()}
            onSearch={() => setPaletteOpen(true)}
            onCompose={() => void compose()}
          />
        ) : (
          <>
            <div
              className={cn(
                'list-heading flex items-center justify-between pt-5.25 pb-4.75 px-7 shrink-0 gap-4 [&_h1]:m-0 [&_h1]:flex',
                '[&_h1]:items-center [&_h1]:gap-2.5 [&_h1]:text-[22px] [&_h1]:tracking-[-0.65px] [&_h1]:leading-[1.3]',
                '[&_h1]:font-semibold [&_h1>span]:text-[12px] [&_h1>span]:tracking-[0] [&_h1>span]:font-medium',
                '[&_h1>span]:text-muted [&_h1>span]:bg-surface [&_h1>span]:border [&_h1>span]:border-solid',
                '[&_h1>span]:border-border [&_h1>span]:py-[2px] [&_h1>span]:px-1.75 [&_h1>span]:rounded-md',
                '[&_h1>span]:tabular-nums [&_p]:text-muted [&_p]:text-[12px] [&_p]:mt-1.75 [&_p]:mb-0 [&_p]:mx-0',
                '@max-[900px]/mail:pl-5.5 @max-[900px]/mail:pr-5.5 @max-[680px]/mail:pt-5 @max-[680px]/mail:pb-4.25',
                '@max-[680px]/mail:px-5 @max-[440px]/mail:[&_h1]:text-[21px]',
              )}
            >
              <div className="list-title min-w-0">
                <div className="list-eyebrow [&_svg]:text-faint flex items-center gap-1.75 text-[11px] text-muted mb-1.5">
                  Mail <ChevronRight size={10} />
                  <Dropdown
                    trigger={
                      <button
                        className={cn(
                          'account-switcher inline-flex items-center gap-1.5 py-[2px] px-1.25 my-[-2px] -mx-1.25 border-0 rounded-xs',
                          'bg-none bg-transparent text-[inherit] min-w-0 [&>span:not(.account-mark)]:overflow-hidden',
                          '[&>span:not(.account-mark)]:text-ellipsis [&>span:not(.account-mark)]:whitespace-nowrap hover:text-foreground',
                          'hover:bg-hover data-popup-open:text-foreground data-popup-open:bg-hover',
                        )}
                        aria-label="Switch account"
                      >
                        {account && <AccountMark account={account} size={16} />}
                        <span>{account?.name || 'All accounts'}</span>
                        <ChevronDown size={11} />
                      </button>
                    }
                  >
                    <div className="account-menu [&_.menu-item]:min-h-12 [&_.menu-item]:gap-3 w-62.5 max-w-[calc(100vw_-_40px)] max-h-[min(420px,_65vh)] overflow-y-auto">
                      <div className="menu-label py-1.75 px-2.5 text-[11px] text-muted">
                        Mail accounts
                      </div>
                      <MenuRadioGroup
                        value={account?.id ?? ''}
                        onValueChange={(value) =>
                          go({ view, q: route.q, ...(value ? { account: value } : {}) })
                        }
                      >
                        <MenuRadioItem value="">
                          <Inbox size={15} />
                          <span
                            className={cn(
                              'account-menu-label [&_strong]:block [&_strong]:overflow-hidden [&_strong]:text-ellipsis',
                              '[&_strong]:whitespace-nowrap [&_small]:block [&_small]:overflow-hidden [&_small]:text-ellipsis',
                              '[&_small]:whitespace-nowrap [&_strong]:font-medium [&_small]:text-muted [&_small]:text-[10px]',
                              '[&_small]:mt-[2px] flex-1 min-w-0',
                            )}
                          >
                            <strong>All accounts</strong>
                            <small>Unified inbox</small>
                          </span>
                        </MenuRadioItem>
                        <div className="account-menu-divider h-[1px] m-1.25 bg-border" />
                        {accounts.map((item) => (
                          <MenuRadioItem key={item.id} value={item.id}>
                            <AccountMark account={item} size={28} />
                            <span
                              className={cn(
                                'account-menu-label [&_strong]:block [&_strong]:overflow-hidden [&_strong]:text-ellipsis',
                                '[&_strong]:whitespace-nowrap [&_small]:block [&_small]:overflow-hidden [&_small]:text-ellipsis',
                                '[&_small]:whitespace-nowrap [&_strong]:font-medium [&_small]:text-muted [&_small]:text-[10px]',
                                '[&_small]:mt-[2px] flex-1 min-w-0',
                              )}
                            >
                              <strong>{item.name}</strong>
                              <small>{item.email}</small>
                            </span>
                          </MenuRadioItem>
                        ))}
                      </MenuRadioGroup>
                    </div>
                  </Dropdown>
                </div>
                <h1>
                  {title}
                  <span>
                    {view === 'drafts'
                      ? (
                          total +
                          localDraftsHere.filter((d) => !d.serverId).length -
                          (allDraftItems.length - draftItems.length)
                        ).toLocaleString()
                      : total.toLocaleString() + (incomplete.length ? '+' : '')}
                  </span>
                </h1>
                {route.q && (
                  <p className="search-summary flex items-baseline gap-1.5 min-w-0">
                    <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                      Results for “{route.q}”
                    </span>
                    <IconButton
                      label="Clear search"
                      onClick={() => {
                        setSearch('')
                        go({ q: undefined }, false)
                      }}
                    >
                      <X size={13} />
                    </IconButton>
                    {wider && (
                      <>
                        <span className="text-faint" aria-hidden="true">
                          ·
                        </span>
                        <button
                          className="search-wider shrink-0 border-0 bg-none bg-transparent p-0 text-primary text-[12px] hover:underline"
                          onClick={searchWider}
                        >
                          {wider.label}
                        </button>
                      </>
                    )}
                  </p>
                )}
              </div>
              <div className="list-heading-actions flex items-center gap-1.25 @max-[680px]/mail:gap-[2px]">
                <IconButton
                  label="Refresh mail"
                  shortcut={keys('refresh')}
                  onClick={() => void refresh()}
                >
                  <RefreshCw
                    size={15}
                    className={cn(
                      mail.isFetching && !mail.isFetchingNextPage && 'spin animate-spin',
                    )}
                  />
                </IconButton>
                <IconButton
                  label={'Search ' + searchName}
                  shortcut={keys('search')}
                  onClick={focusSearch}
                >
                  <Search size={16} />
                </IconButton>
                {view !== 'drafts' && (
                  <Dropdown
                    trigger={
                      <IconButton label="Display options">
                        <Rows3 size={15} />
                      </IconButton>
                    }
                  >
                    <div className="menu-label py-1.75 px-2.5 text-[11px] text-muted">
                      Message density
                    </div>
                    <MenuRadioGroup value={density} onValueChange={setDensity}>
                      <MenuRadioItem value="comfortable">Comfortable</MenuRadioItem>
                      <MenuRadioItem value="compact">Compact</MenuRadioItem>
                    </MenuRadioGroup>
                    <div className="menu-label py-1.75 px-2.5 text-[11px] text-muted">
                      Inbox style
                    </div>
                    <MenuRadioGroup value={inboxStyle} onValueChange={setInboxStyle}>
                      <MenuRadioItem value="standard">Standard</MenuRadioItem>
                      <MenuRadioItem value="notched">Notched</MenuRadioItem>
                    </MenuRadioGroup>
                  </Dropdown>
                )}
              </div>
            </div>
            {!!filterChips.length && (
              <div
                className="active-filters flex flex-wrap items-center gap-1.5 pt-0 pb-3.5 px-7 @max-[680px]/mail:pl-5 @max-[680px]/mail:pr-5"
                aria-label="Active filters"
              >
                {filterChips.map(([key, value]) => (
                  <button
                    key={key}
                    className={cn(
                      'filter-chip [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap inline-flex items-center',
                      'gap-2 max-w-65 py-1 px-2 text-[11px] text-primary border border-solid border-primary/25 bg-primary-tint',
                      'rounded-sm',
                    )}
                    aria-label={'Remove ' + (filterLabels[key] || key) + ' filter'}
                    onClick={() => setFilters((current) => ({ ...current, [key]: undefined }))}
                  >
                    <span>
                      {filterLabels[key] || key}
                      {typeof value === 'string' &&
                        ': ' + (key === 'after' || key === 'before' ? chipDate(value) : value)}
                    </span>
                    <X size={12} />
                  </button>
                ))}
                <button
                  className="clear-filters border-0 bg-none bg-transparent text-muted text-[11px] py-1 px-2 hover:text-foreground"
                  onClick={() => setFilters({})}
                >
                  Clear all
                </button>
              </div>
            )}
            {view !== 'drafts' && (
              <div
                className={cn(
                  'list-toolbar flex items-center gap-4 h-11.5 py-0 px-7 border-b border-solid border-b-border shrink-0',
                  '@max-[900px]/mail:pl-5.5 @max-[900px]/mail:pr-5.5 @max-[680px]/mail:py-0 @max-[680px]/mail:px-5',
                  '@max-[680px]/mail:gap-3.5',
                )}
              >
                <Checkbox
                  aria-label={selected.size ? 'Deselect all' : 'Select loaded conversations'}
                  checked={
                    allMatching ||
                    (conversations.length > 0 && selected.size === conversations.length)
                  }
                  indeterminate={
                    !allMatching && selected.size > 0 && selected.size < conversations.length
                  }
                  disabled={!conversations.length || busy}
                  onCheckedChange={() => {
                    setSelected(
                      selected.size ? new Set() : new Set(conversations.map((c) => c.key)),
                    )
                    setAllMatching(false)
                  }}
                />
                <div
                  className={cn(
                    'list-tabs flex gap-5 h-full [&_button]:bg-none [&_button]:bg-transparent [&_button]:border-0',
                    '[&_button]:border-b-2 [&_button]:border-solid [&_button]:border-b-transparent [&_button]:py-0',
                    '[&_button]:px-[1px] [&_button]:text-[12px] [&_button]:text-muted [&_button:hover]:text-foreground',
                    '[&_button.active]:text-foreground [&_button.active]:border-b-primary [&_button.active]:font-medium',
                    '@max-[440px]/mail:gap-4',
                  )}
                >
                  <button
                    aria-pressed={!filters.unread}
                    className={cn(!filters.unread && 'active')}
                    onClick={() => setFilters((f) => ({ ...f, unread: undefined }))}
                  >
                    All messages
                  </button>
                  <button
                    aria-pressed={!!filters.unread}
                    className={cn(filters.unread && 'active')}
                    title={
                      'Show only unread conversations' +
                      (keys('toggleUnread') ? ' · ' + keys('toggleUnread') : '')
                    }
                    onClick={() => setFilters((f) => ({ ...f, unread: true }))}
                  >
                    Unread
                  </button>
                </div>
                <div className="list-toolbar-actions flex items-center gap-4.5 ml-auto [&>.button]:font-normal @max-[680px]/mail:gap-2.5">
                  <Button
                    variant="ghost"
                    size="small"
                    title={'Filter conversations' + (keys('filter') ? ' · ' + keys('filter') : '')}
                    onClick={() => setFilterOpen(true)}
                  >
                    <SlidersHorizontal size={13} />
                    Filter
                    {hasFilters && (
                      <span className="filter-dot bg-primary w-1.25 h-1.25 rounded-full" />
                    )}
                  </Button>
                </div>
              </div>
            )}
            {!!selected.size && view !== 'drafts' && (
              <div
                className={cn(
                  'selection-bar absolute z-10 bottom-12.5 left-[50%] transform-[translateX(-50%)] flex items-center gap-1.25',
                  'py-2.5 px-3 max-w-[calc(100%_-_24px)] whitespace-nowrap border border-solid border-border-strong rounded-xl',
                  'bg-raised shadow-[0_8px_28px_#0003,_0_2px_5px_#0002] animate-[selection-appear_140ms_ease-out]',
                  '@max-[440px]/mail:gap-[2px] @max-[440px]/mail:p-2 @max-[440px]/mail:[&_.toolbar-divider]:my-0',
                  '@max-[440px]/mail:[&_.toolbar-divider]:mx-[2px]',
                )}
                role="region"
                aria-label="Selection actions"
              >
                <div className="selection-summary flex flex-col gap-[2px] min-w-20.5 py-0 px-1.5 @max-[440px]/mail:min-w-18.5 @max-[440px]/mail:py-0 @max-[440px]/mail:px-1">
                  <span
                    className="selection-count text-[12px] text-foreground font-medium tabular-nums"
                    role="status"
                  >
                    {selectedCount.toLocaleString()} selected
                  </span>
                  {!allMatching && total > selected.size && (
                    <button
                      className="border-0 bg-none bg-transparent text-primary text-[11px] p-0 text-left hover:underline"
                      disabled={busy}
                      onClick={() => setAllMatching(true)}
                    >
                      Select all {total.toLocaleString()}
                    </button>
                  )}
                </div>
                <span className="toolbar-divider w-[1px] h-4.25 bg-border-strong my-0 mx-1" />
                {offersAction(view, 'archive') && (
                  <HintIconButton
                    label="Archive selected"
                    shortcut={keys('archive')}
                    disabled={busy}
                    hint={unavailable('archive')}
                    onClick={() => void act('archive')}
                  >
                    <Archive size={16} />
                  </HintIconButton>
                )}
                <IconButton
                  label="Mark selected as read"
                  shortcut={keys('read')}
                  disabled={busy}
                  onClick={() => void act('read')}
                >
                  <MailOpen size={16} />
                </IconButton>
                {offersAction(view, 'trash') && (
                  <HintIconButton
                    label="Move selected to trash"
                    shortcut={keys('trash')}
                    disabled={busy}
                    hint={unavailable('trash')}
                    onClick={() => void act('trash')}
                  >
                    <Trash2 size={16} />
                  </HintIconButton>
                )}
                <Dropdown
                  trigger={
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      aria-label="More selection actions"
                    >
                      <MoreHorizontal size={16} />
                    </Button>
                  }
                >
                  <MenuItem onClick={() => void act('unread')}>
                    <Mail size={14} />
                    Mark as unread
                    <ShortcutHint id="unread" className="menu-shortcut ml-auto" />
                  </MenuItem>
                  <MenuItem onClick={() => void act(selectionStarred ? 'unstar' : 'star')}>
                    <Star size={14} />
                    {selectionStarred ? 'Remove star' : 'Star'}
                    <ShortcutHint id="star" className="menu-shortcut ml-auto" />
                  </MenuItem>
                  <MenuItem
                    onClick={() => openMove(targets())}
                    disabled={allMatching || !!unavailable('move')}
                  >
                    <FolderInput size={14} />
                    Move to folder
                    <ShortcutHint id="move" className="menu-shortcut ml-auto" />
                  </MenuItem>
                  {offersAction(view, 'spam') && (
                    <MenuItem onClick={() => void act('spam')} disabled={!!unavailable('spam')}>
                      <ShieldX size={14} />
                      Mark as spam
                      <ShortcutHint id="spam" className="menu-shortcut ml-auto" />
                    </MenuItem>
                  )}
                  {offersAction(view, 'notSpam') && (
                    <MenuItem
                      onClick={() => void act('notSpam')}
                      disabled={!!unavailable('notSpam')}
                    >
                      <ShieldCheck size={14} />
                      Not spam
                      <ShortcutHint id="notSpam" className="menu-shortcut ml-auto" />
                    </MenuItem>
                  )}
                  {offersAction(view, 'restore') && (
                    <MenuItem
                      onClick={() => void act('restore')}
                      disabled={!!unavailable('restore')}
                    >
                      <Inbox size={14} />
                      Restore to inbox
                      <ShortcutHint id="restore" className="menu-shortcut ml-auto" />
                    </MenuItem>
                  )}
                  {offersAction(view, 'destroy') && (
                    <MenuItem
                      danger
                      onClick={() => void act('destroy')}
                      disabled={!!unavailable('destroy')}
                    >
                      <Trash2 size={14} />
                      Delete permanently
                    </MenuItem>
                  )}
                  {[
                    ...new Set([
                      unavailable('move'),
                      offersAction(view, 'destroy') && unavailable('destroy'),
                    ]),
                  ]
                    .filter(Boolean)
                    .map((reason) => (
                      <p
                        className="menu-note max-w-60 mt-1 mb-0 mx-0 pt-1.75 pb-1.25 px-2.5 border-t border-solid border-t-border text-[11px] leading-[1.5] text-muted"
                        key={String(reason)}
                      >
                        {reason}
                      </p>
                    ))}
                </Dropdown>
                <span className="toolbar-divider w-[1px] h-4.25 bg-border-strong my-0 mx-1" />
                <IconButton
                  label="Clear selection"
                  shortcut={keys('back')}
                  disabled={busy}
                  onClick={() => {
                    setSelected(new Set())
                    setAllMatching(false)
                    listRef.current?.focus()
                  }}
                >
                  <X size={14} />
                </IconButton>
              </div>
            )}
            {view === 'drafts' && !!draftSelected.size && (
              <DraftSelectionBar
                count={draftSelected.size}
                total={draftItems.filter(deletable).length}
                onSelectAll={() =>
                  setDraftSelected(new Set(draftItems.filter(deletable).map((item) => item.key)))
                }
                onDelete={() => discardDrafts(draftSelected)}
                onClear={() => setDraftSelected(new Set())}
              />
            )}
            {(mail.isError || mail.data?.pages.some((p) => p.failedAccounts.length)) && (
              <div
                className={cn(
                  'connection-banner [&_button]:ml-auto [&_button]:border-0 [&_button]:bg-none [&_button]:bg-transparent',
                  '[&_button]:text-primary py-2.25 px-7.5 text-[11px] flex items-center gap-2.25 text-secondary bg-primary-tint',
                )}
              >
                <WifiOff size={13} />
                {mail.isError
                  ? friendlyError(mail.error)
                  : 'Some accounts are unavailable. Showing mail from connected accounts.'}
                <button onClick={() => void refresh()}>Retry</button>
              </div>
            )}
            {!!incomplete.length && view !== 'drafts' && !arrivingMail && (
              <div
                className={cn(
                  'indexing-notice flex flex-wrap items-center justify-between gap-[4px_14px] py-2 px-7 border-b border-solid',
                  'border-b-border text-[11px] text-muted @max-[680px]/mail:pl-5 @max-[680px]/mail:pr-5',
                )}
                role="status"
              >
                <span>
                  Still indexing {incomplete.map((a) => a.name).join(' and ')} — older mail may be
                  missing
                </span>
                {incomplete.length === 1 && incomplete[0].indexing && (
                  <IndexingMeter indexing={incomplete[0].indexing} label="Indexed" />
                )}
              </div>
            )}
            {view === 'drafts' ? (
              <div className="draft-list flex-1 overflow-auto">
                <SubmissionList
                  submissions={pendingSendsHere}
                  accounts={accounts}
                  onOpenDraft={setComposer}
                  notify={notify}
                />
                {!!pendingSendsHere.length && !!draftItems.length && (
                  <h2 className="draft-section-label m-0 pt-4.5 pb-1.5 px-8 text-[11px] font-medium text-muted @max-[680px]/mail:pl-5 @max-[680px]/mail:pr-5">
                    Drafts
                  </h2>
                )}
                <DraftRows
                  items={draftItems}
                  held={heldSends.held}
                  accounts={accounts}
                  selected={draftSelected}
                  onOpen={(item) => void openDraft(item)}
                  onSelect={toggleDraft}
                  onDelete={discardDrafts}
                />
                {mail.hasNextPage && (
                  <div className="load-more flex items-center justify-center gap-2 text-[12px] text-muted p-3.75">
                    <Button
                      disabled={mail.isFetchingNextPage}
                      onClick={() => void mail.fetchNextPage()}
                    >
                      {mail.isFetchingNextPage ? 'Loading…' : 'Load more server drafts'}
                    </Button>
                  </div>
                )}
                {!draftItems.length &&
                  !pendingSendsHere.length &&
                  !mail.isLoading &&
                  (route.q ? (
                    <EmptyState
                      {...emptyListState(view, {
                        searching: true,
                        unreadOnly: false,
                        scope: title,
                      })}
                    >
                      {wider && <Button onClick={searchWider}>{wider.label}</Button>}
                    </EmptyState>
                  ) : (
                    <EmptyState
                      icon={FileText}
                      title="No drafts"
                      description="Messages you start writing are saved here automatically."
                    >
                      <Button onClick={() => void compose()}>Write a message</Button>
                    </EmptyState>
                  ))}
              </div>
            ) : !conversations.length && mail.isLoading ? (
              <MailListLoading
                label={route.q ? 'Searching mail' : 'Loading messages'}
                conversations
              />
            ) : (
              <ConversationList
                emptyState={
                  !conversations.length && (
                    <EmptyState
                      {...emptyListState(view, {
                        searching: !!route.q || hasSearchFilters,
                        unreadOnly: !!filters.unread,
                        scope: narrowed ? title : undefined,
                        syncing: arrivingMail
                          ? { names: incomplete.map((a) => a.name), only: accounts.length === 1 }
                          : undefined,
                        keys,
                      })}
                    >
                      {arrivingMail &&
                        incomplete.length === 1 &&
                        !!incomplete[0].indexing?.total && (
                          <span className="text-[11px] text-muted">
                            <IndexingMeter indexing={incomplete[0].indexing} label="Indexed" />
                          </span>
                        )}
                      {(hasSearchFilters || (!!route.q && wider)) && (
                        <div className="empty-actions flex flex-wrap justify-center gap-2">
                          {wider && <Button onClick={searchWider}>{wider.label}</Button>}
                          {hasSearchFilters && (
                            <Button onClick={() => setFilters({})}>Clear filters</Button>
                          )}
                        </div>
                      )}
                      {view === 'inbox' &&
                        !route.q &&
                        !hasFilters &&
                        !arrivingMail &&
                        keys('compose') && (
                          <span className="empty-hint inline-flex items-center gap-2 text-[12px] text-faint">
                            <ShortcutHint id="compose" /> Write a message
                          </span>
                        )}
                    </EmptyState>
                  )
                }
                conversations={conversations}
                accounts={accounts}
                queryId={queryId}
                total={total}
                density={density}
                selected={selected}
                allMatching={allMatching}
                focused={focused}
                busy={busy}
                remoteImages={settings.remoteImages}
                view={view}
                hasNextPage={!!mail.hasNextPage}
                isFetchingNextPage={mail.isFetchingNextPage}
                listRef={listRef}
                handleRef={listHandle}
                offsets={offsets}
                onFetchNextPage={() => void mail.fetchNextPage()}
                onOpen={openChosen}
                onFocus={setFocused}
                onSelect={toggle}
                onAction={(action, conversation) =>
                  void act(action, [
                    { accountId: conversation.accountId, threadId: conversation.id },
                  ])
                }
                onAuth={authFromRow}
                onContextAction={(action, conversation) => {
                  void act(
                    action,
                    conversationContextTargets(conversation, conversations, selected, allMatching),
                  )
                }}
                onContextMove={(conversation) =>
                  openMove(
                    conversationContextTargets(conversation, conversations, selected, false)!,
                  )
                }
              />
            )}
            <footer
              className={cn(
                'list-footer flex items-center justify-between border-t border-solid border-t-border min-h-8.25 py-0 px-6',
                'text-muted text-[10px] gap-4 [&>span]:flex [&>span]:items-center [&>span]:gap-1.5 [&_kbd]:h-4.25',
                '[&_kbd]:min-w-4.25 [&_kbd]:py-0 [&_kbd]:px-[3px] [&_kbd]:text-[9px] @max-[900px]/mail:py-0',
                '@max-[900px]/mail:px-5',
              )}
            >
              <MailActivityStatus
                activity={mailActivity}
                refresh={() => void refresh()}
                fallback={
                  <span className="flex items-center gap-1.5">
                    {busy || unanswered ? (
                      <>
                        <Spinner size={11} />
                        {progress || 'Updating…'}
                      </>
                    ) : (
                      <>
                        <span
                          className={cn(
                            'connection-dot w-1.25 h-1.25 rounded-full bg-success inline-block shrink-0',
                            accounts.some((a) => a.status !== 'connected') &&
                              'connection-pending bg-danger',
                          )}
                        />
                        {accounts.every((a) => a.status === 'connected')
                          ? 'All accounts connected'
                          : accounts.filter((a) => a.status === 'connected').length +
                            ' of ' +
                            accounts.length +
                            ' connected'}
                      </>
                    )}
                  </span>
                }
              />
              <button
                className={cn(
                  'footer-shortcuts flex items-center gap-1.5 bg-none bg-transparent border-0 text-muted text-[10px] py-1 px-0',
                  'hover:text-foreground [&>span:not(.shortcut-keys)]:mr-2.25 @max-[900px]/mail:[&_span]:hidden',
                  '@max-[440px]/mail:[&>.shortcut-keys:not(.footer-help-keys)]:hidden',
                )}
                onClick={() => setHelp(true)}
                aria-label="Show keyboard shortcuts"
              >
                <ShortcutHint id="next" />
                <ShortcutHint id="previous" />
                <span>Navigate</span>
                <ShortcutHint id="open" />
                <span>Open</span>
                <ShortcutHint id="shortcuts" className="footer-help-keys" />
                <span>Shortcuts</span>
              </button>
            </footer>
          </>
        )}
      </main>
      {overlays}
    </div>
  )
}
