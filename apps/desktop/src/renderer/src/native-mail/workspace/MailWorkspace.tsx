import { Select, useContextMenuTrigger, type ContextMenuEntry } from '@inlark/ui'
import {
  Archive,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Link2,
  MailForward,
  Mail,
  MailMinus,
  MailOpen,
  RefreshCw,
  Reply,
  Search,
  SquarePen,
  Terminal,
  Trash2,
} from '@inlark/ui/icons'
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { CodeLanding, codeHomeView, type CodeHomeView } from '../../CodeLanding'
import { ContactsDirectory } from '../../ContactsDirectory'
import { GmailDraftsPanel } from '../../GmailDraftsPanel'
import { Home } from '../../Home'
import { MailActivityStatus } from '../../MailActivityStatus'
import { nativeMessageMenu, type MessageRowActions } from '../../NativeMessageRow'
import { ProjectLinkDialog, ProjectsPanel, projectCommands } from '../../Projects'
import { codeRepositories, isCodeLocation, type CodeLocation } from '../../CodeProjects'
import { useRepositoryPreference } from '../../repositories/useRepositoryPreference'
import { useCodePreload } from '../../repositories/useCodePreload'
import { SenderCleanupDialog, SenderCleanupPanel, useSenderCleanup } from '../../SenderCleanup'
import { CodexEmailBridge, makeCodexEmailContext } from '../../codex-email'
import { useCodexControls } from '../../CodexControls'
import { gmailSearchFolder } from '../../gmail-search'
import { nativeMailKeys, nativeMailScope } from '../../native-mail-cache'
import { useDelayedPending } from '../../use-remote-resource'
import { useMailRemovalMotion } from '../../use-mail-removal-motion'
import {
  type FollowUp,
  type FollowUpMode,
  type GmailDraft,
  type NativeBody,
  type NativeConversation,
  type NativeFolder,
  type NativeIdentity,
  type NativeJmap,
  type NativeList,
  type NativeMailProvider,
  type NativeMessage,
  type NativeSession,
} from '../contracts'
import { AddAccountForm } from '../accounts/AddAccountForm'
import { mergeMailSession, removeMailAccount } from '../accounts/sessions'
import { useFollowUps } from '../follow-ups/useFollowUps'
import { MailboxPane } from '../inbox/MailboxPane'
import { useMailActions } from '../inbox/useMailActions'
import { useMailSelection } from '../inbox/useMailSelection'
import { useMessageFocus } from '../inbox/useMessageFocus'
import { MailSidebar } from '../navigation/MailSidebar'
import type { MailPanel } from '../navigation/navigation-state'
import { useMailNavigation } from '../navigation/useMailNavigation'
import { precacheNativeMessages, queryRecentNativeMessages } from '../precache'
import { useMailPreloadCount } from '../preload-count'
import { useMailShortcuts } from '../navigation/useMailShortcuts'
import { NativeReader } from '../reader/NativeReader'
import type { ReaderToolbarAction } from '../reader/ReaderToolbar'
import { useScheduledMail } from '../scheduled/useScheduledMail'
import { useMailSearch } from '../search/useMailSearch'
import { MailSearchForm } from '../search/MailSearchForm'

import {
  smartCategories,
  smartGroups,
  smartSender,
  type SenderRule,
  type SmartMode,
} from '../../smart-inbox'

import { responseDraft, type ComposeSeed, type ResponseMode } from '../../mail-actions'

import { FollowUpEditor, FollowUpList } from '../../FollowUpControls'
import { dueFollowUps, followUpMessageFilter } from '../../follow-up'
import {
  conversationPageSize,
  conversationTimeline,
  visibleConversation,
} from '../../gmail-conversation'

import { NativeComposer as Composer } from '../compose/NativeComposer'
import { button, muted } from '../controls'
import { addresses, messageText, when } from '../formatting'
import { RowUnsubscribeButton } from '../inbox/RowUnsubscribeButton'
import { smartSections } from '../inbox/SmartSection'
import { blankGmailDraft, chooseFolder, messageGroups } from '../model'
import { useCachedRemote, useRemote } from '../queries'
import { useNativeMailCache, useNativeMailServices } from '../runtime'
import { ScheduledOutbox } from '../scheduled/ScheduledOutbox'
import { SettingsScreen, type SettingsSection } from '../settings/SettingsScreen'
import { useUnsubscribe } from '../use-unsubscribe'
import { useCodexMailbox } from '../use-codex-mailbox'
import { useWorkspaceTasks } from '../../tasks/useWorkspaceTasks'
import { TasksWorkspace, type TaskCodeTarget } from '../../tasks/TasksWorkspace'
import type { TaskFilter } from '../../tasks/model'
import type { CalendarRequest } from '../../calendar-tasks'

type Provider = NativeMailProvider
const pageSize = 30
export function MailWorkspace({
  client: defaultClient,
  session,
  leave,
  provider: defaultProvider,
  updateSession,
  clientForProvider,
  calendarOpen,
  openCalendar,
  calendarContent,
  onNavigateMail,
}: {
  client: NativeJmap
  session: NativeSession
  leave: () => void
  provider: Provider
  updateSession?: (session: NativeSession | null) => void
  clientForProvider?: (provider: Provider) => NativeJmap
  calendarOpen: boolean
  openCalendar: (request?: CalendarRequest) => void
  calendarContent?: (navigation: { openTask: (id: string) => void }) => ReactNode
  onNavigateMail?: () => void
}) {
  const mailCache = useNativeMailCache()
  const services = useNativeMailServices()
  const { gmail, drafts: gmailDrafts, followUp: gmailFollowUp } = services
  const navigation = useMailNavigation(session, defaultProvider)
  const selectedAccount =
    session.accounts.find((item) => item.id === navigation.state.accountId) ??
    session.accounts.find((item) => item.id === session.primaryAccountId) ??
    session.accounts[0]!
  const accountId = selectedAccount.id
  const { folder, page, selected, panel } = navigation.state
  const provider = selectedAccount.provider ?? defaultProvider
  const client = clientForProvider?.(provider) ?? defaultClient
  const { setPage, selectMessage: setSelected } = navigation
  const showOutbox = panel === 'scheduled'
  const showFollowUps = panel === 'follow-ups'
  const showRevenue = panel === 'revenue'
  const showCode = panel === 'code' || panel === 'qa' || panel === 'revenue'
  const showQa = panel === 'qa'
  const showProjects = panel === 'projects' || panel === 'code-projects'
  const showContacts = panel === 'contacts'
  const showTasks = panel === 'tasks'
  const workspaceTasks = useWorkspaceTasks()
  const [taskOpenRequest, setTaskOpenRequest] = useState<{ id: string; sequence: number }>()
  function openTaskFromCalendar(id: string) {
    setTaskOpenRequest({ id, sequence: Date.now() })
    setTaskFilter(
      workspaceTasks.tasks?.find((task) => task.id === id)?.completedAt ? 'completed' : 'all',
    )
    openPanel('tasks')
  }
  const [taskFilter, setTaskFilter] = useRepositoryPreference<TaskFilter>(
    'workspace-tasks',
    'filter',
    'all',
    (value): value is TaskFilter =>
      ['all', 'codex', 'repeating', 'completed'].includes(value as string),
  )
  const showDrafts = panel === 'drafts'
  const messageList = useRef<HTMLDivElement>(null)
  const [inboxMode, setInboxMode] = useState<SmartMode>('classic')
  const [rules, setRules] = useState<ReadonlyMap<string, SenderRule>>(() => new Map())
  const [refresh, setRefresh] = useState(0)
  const [compose, setCompose] = useState(false)
  const [composeSeed, setComposeSeed] = useState<ComposeSeed>()
  const mailSearch = useMailSearch({
    provider,
    list: messageList,
    readerOpen: compose || !!selected,
    onApply: () => {
      if (homeActive || panel)
        navigation.openFolder(homeActive ? (inboxFolder?.id ?? '') : folderId)
      setPage(0)
      closeMessage()
    },
  })
  const {
    setOpen: setSearchOpen,
    query: search,
    setQuery: setSearch,
    clear: clearSearch,
  } = mailSearch
  const pendingChanges = useSyncExternalStore(
    mailCache.changes.subscribe,
    mailCache.changes.getSnapshot,
  )
  const [composeEpoch, setComposeEpoch] = useState(0)
  const [sendBusy, setSendBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [disconnecting, setDisconnecting] = useState(false)
  const disconnectingNow = useRef(false)
  const [addingAccount, setAddingAccount] = useState(false)
  const [connectingAccount, setConnectingAccount] = useState(false)
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null)
  const settingsOpen = settingsSection !== null
  const settingsOpener = useRef<HTMLElement | null>(null)
  const [messageDialog, setMessageDialog] = useState<{
    accountId: string
    emailId: string
    kind: 'project' | 'cleanup'
  }>()
  const optionsTrigger = useRef<HTMLButtonElement>(null)
  const followUpTrigger = useRef<HTMLButtonElement>(null)
  const followUpEditor = useRef<HTMLDivElement>(null)
  const settingsTrigger = useRef<HTMLButtonElement>(null)
  const [activeProject, setActiveProject] = useState('')
  const [projectRevision, setProjectRevision] = useState(0)
  const directoryKey = ['project-directory', accountId, projectRevision] as const
  const projectDirectory = useCachedRemote(
    directoryKey,
    () => projectCommands.list(accountId),
    provider === 'gmail' && !disconnecting,
  )
  const [codeLocation, setCodeLocation] = useRepositoryPreference<CodeLocation | null>(
    accountId,
    'active-repository',
    null,
    isCodeLocation,
  )
  useCodePreload(
    projectDirectory.value?.projects,
    codeLocation?.repositoryId,
    provider === 'gmail' && !disconnecting,
  )
  const [qaScopeRequest, setQaScopeRequest] = useState<{ repositoryId: string; sequence: number }>()
  const [pendingTaskCode, setPendingTaskCode] = useState<TaskCodeTarget | null>(null)
  const [codeView, setCodeView] = useRepositoryPreference<CodeHomeView>(
    accountId,
    'code-landing',
    'overview',
    codeHomeView,
  )
  const [sidebarCollapsed, setSidebarCollapsed] = useRepositoryPreference<boolean>(
    'workspace',
    'sidebar-collapsed',
    false,
    (value): value is boolean => typeof value === 'boolean',
  )
  function selectCode(location: CodeLocation | null) {
    setCodeLocation(location)
    setCodeView('overview')
    openPanel('code')
  }
  function openTaskCode(target: TaskCodeTarget) {
    if (target.accountId && target.accountId !== accountId) {
      if (!session.accounts.some((account) => account.id === target.accountId))
        return 'Reconnect the linked account in Settings to open this repository.'
      setPendingTaskCode(target)
      switchAccount(target.accountId)
      return
    }
    if (target.section === 'qa') openQa(target.repositoryId)
    else
      selectCode({
        projectId: target.projectId,
        repositoryId: target.repositoryId,
        section: target.section,
        taskId: target.taskId,
        sequence: Date.now(),
      })
  }
  useEffect(() => {
    if (pendingTaskCode && pendingTaskCode.accountId === accountId) {
      openTaskCode(pendingTaskCode)
      setPendingTaskCode(null)
    }
  }, [accountId, pendingTaskCode])
  function openQa(repositoryId: string) {
    setCodeLocation(null)
    setCodeView('qa')
    setQaScopeRequest({ repositoryId, sequence: Date.now() })
    openPanel('code')
  }
  function returnToMail() {
    onNavigateMail?.()
    closeMessage()
    navigation.closePanel()
  }
  const codeNavigation = {
    landingView: codeView,
    projects: projectDirectory.value?.projects ?? [],
    active: codeRepositories(projectDirectory.value?.projects ?? []).some(
      ({ project, repository }) =>
        project.id === codeLocation?.projectId && repository.id === codeLocation.repositoryId,
    )
      ? codeLocation
      : null,
    select: selectCode,
    openQa,
    manage: () => openPanel('code-projects'),
    managing: panel === 'code-projects',
    loading: provider === 'gmail' && !projectDirectory.value && !projectDirectory.error,
    error: projectDirectory.error,
    retry: () => {
      void mailCache.client.invalidateQueries({ queryKey: directoryKey })
    },
  }
  const [draftRevision, setDraftRevision] = useState(0)
  const [draftSupportRevision, setDraftSupportRevision] = useState(0)
  const [editingFollowUp, setEditingFollowUp] = useState('')
  const [activeFollowUp, setActiveFollowUp] = useState('')
  const account = session.accounts.find((a) => a.id === accountId)
  const folderResult = useCachedRemote<NativeFolder[]>(
    nativeMailKeys.folders(provider, accountId),
    async () =>
      (await client.mailboxes(accountId)).mailboxes.sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
      ),
    !disconnecting,
    true,
  )
  const folders = folderResult.value ?? []
  const inboxFolder = folders.find((item) => item.role === 'inbox')
  const homeActive = navigation.homeActive
  const preloadCount = useMailPreloadCount()
  const recentListLimit = Math.max(pageSize, preloadCount)
  const homeList = useCachedRemote<NativeList>(
    nativeMailKeys.list(provider, accountId, inboxFolder?.id ?? '', 0, recentListLimit, ''),
    () => queryRecentNativeMessages(client, accountId, inboxFolder!.id, recentListLimit),
    !!inboxFolder && !disconnecting,
    true,
  )
  useEffect(() => {
    if (disconnecting || !homeList.value || preloadCount === 0) return
    const controller = new AbortController()
    void precacheNativeMessages({
      cache: mailCache,
      client,
      provider,
      accountId,
      messages: homeList.value.emails,
      signal: controller.signal,
      limit: preloadCount,
    })
    return () => controller.abort()
  }, [
    mailCache,
    client,
    provider,
    accountId,
    homeList.value,
    homeList.updatedAt,
    disconnecting,
    preloadCount,
  ])
  const folderId = chooseFolder(folders, folder)
  const gmailScope = gmailSearchFolder(folders, folderId)
  const gmailSearching = provider === 'gmail' && !!search
  const queryFolder = gmailSearching ? gmailScope.id : folderId
  const list = useCachedRemote<NativeList>(
    nativeMailKeys.list(provider, accountId, queryFolder, page, pageSize, search),
    () => client.query(accountId, queryFolder, page * pageSize, pageSize, search || undefined),
    !!queryFolder && !disconnecting,
    true,
  )
  const refreshingMail = useDelayedPending(
    homeActive ? homeList.fetching : list.fetching,
    JSON.stringify([provider, accountId, queryFolder, page, search, homeActive]),
  )
  const mailListPending =
    !list.value && !list.error && !folderResult.error && (!folderResult.value || !!queryFolder)
  const message = useCachedRemote<NativeBody>(
    nativeMailKeys.message(provider, accountId, selected),
    () => client.message(accountId, selected),
    !!selected && !disconnecting,
  )
  const unsubscribeTarget =
    provider === 'gmail' && message.value?.unsubscribe?.host
      ? {
          accountId,
          emailId: selected,
          host: message.value.unsubscribe.host,
          sender: message.value.from?.[0]?.name || message.value.from?.[0]?.email,
          subject: message.value.subject,
        }
      : undefined
  const openedUnsubscribe = useUnsubscribe(unsubscribeTarget)
  const activeFolder = folders.find((f) => f.id === folderId)
  const gmailDraftFolder =
    provider === 'gmail' ? folders.find((f) => f.role === 'drafts') : undefined
  const conversationEnabled =
    provider === 'gmail' &&
    !!selected &&
    (showProjects ||
      !['drafts', 'junk', 'trash'].includes(folders.find((f) => f.id === queryFolder)?.role ?? ''))
  const conversation = useCachedRemote<NativeConversation>(
    nativeMailKeys.conversation(accountId, selected),
    () => gmail.conversation(accountId, selected),
    conversationEnabled && !disconnecting,
  )
  useEffect(() => {
    if (refresh === 0 || disconnecting) return
    void mailCache.client.invalidateQueries({ queryKey: nativeMailScope(provider, accountId) })
  }, [mailCache, provider, accountId, refresh, disconnecting])
  const timeline = conversationTimeline(conversation.value?.messages ?? [], message.value)
  const threadKey = JSON.stringify([accountId, selected])
  const [threadExpansion, setThreadExpansion] = useState({
    threadKey: '',
    before: 0,
    after: 0,
  })
  const thread = visibleConversation(
    timeline,
    threadExpansion.threadKey === threadKey ? threadExpansion : undefined,
  )

  function loadThreadMessages(side: 'before' | 'after') {
    setThreadExpansion((current) => {
      const next = current.threadKey === threadKey ? current : { threadKey, before: 0, after: 0 }
      return { ...next, [side]: next[side] + conversationPageSize }
    })
  }

  const identities = useCachedRemote<NativeIdentity[]>(
    nativeMailKeys.identities(provider, accountId),
    () => client.identities(accountId),
    account?.isReadOnly === false && compose && !disconnecting,
  )
  const draftSupport = useRemote<boolean>(
    provider === 'gmail' ? JSON.stringify([accountId, draftSupportRevision]) : '',
    () => gmailDrafts.supported(),
    JSON.stringify([accountId, 'draft-support']),
  )
  const draftResult = useRemote<GmailDraft | null>(
    draftSupport.value === true && (compose || !account?.isReadOnly)
      ? compose
        ? JSON.stringify([accountId, 'edit', composeEpoch])
        : JSON.stringify([accountId, 'summary', draftRevision, refresh])
      : '',
    () => gmailDrafts.load(accountId),
    compose
      ? JSON.stringify([accountId, 'edit', composeEpoch])
      : JSON.stringify([accountId, 'summary']),
  )
  const scheduledMail = useScheduledMail({
    accountId,
    enabled: provider === 'gmail' && draftSupport.value === true,
    sendBusy,
    disconnectingNow,
    notify: setNotice,
    onSubmitted: () => setRefresh((value) => value + 1),
    onQueued: () => {
      setCompose(false)
      setSelected('')
      setDraftRevision((value) => value + 1)
      openPanel('scheduled')
    },
  })
  const {
    entries: scheduleEntries,
    busy: scheduleBusy,
    error: scheduleError,
    ready: scheduleReady,
    queuedCount,
    add: addScheduled,
  } = scheduledMail
  const followUp = useFollowUps({
    accountId,
    enabled: provider === 'gmail' && draftSupport.value === true,
    disconnectingNow,
    notify: setNotice,
  })
  const {
    entries: followUps,
    now: followUpNow,
    busy: followUpBusy,
    note: followUpNote,
    act: followAction,
  } = followUp
  const cleanupEnabled =
    provider === 'gmail' && draftSupport.value === true && account?.isReadOnly === false
  const cleanup = useSenderCleanup(
    accountId,
    cleanupEnabled,
    !disconnecting && !compose && (!selected || settingsOpen),
    (count) => setNotice(`${count} ${count === 1 ? 'message' : 'messages'} moved to Trash.`),
  )
  const cleanedVersion = useRef(0)
  useEffect(() => {
    if (cleanup.revision !== cleanedVersion.current) {
      cleanedVersion.current = cleanup.revision
      setRefresh((value) => value + 1)
    }
  }, [cleanup.revision])

  const draftReady =
    provider !== 'gmail' || draftSupport.value === false || draftResult.value !== undefined
  const title = search
    ? 'Search results'
    : gmailDraftFolder?.id === folderId
      ? 'Gmail drafts'
      : (activeFolder?.name ?? 'Mailbox')
  const canArchive =
    !showCode &&
    !showQa &&
    !showProjects &&
    queryFolder === folderId &&
    activeFolder?.role === 'inbox'
  const canUseSmart = provider === 'gmail' && activeFolder?.role === 'inbox' && !search
  const rowUnsubscribe = (item: NativeMessage) =>
    rowActions && item.unsubscribe?.host ? (
      <RowUnsubscribeButton
        key={JSON.stringify([accountId, item.id, item.unsubscribe.host])}
        accountId={accountId}
        emailId={item.id}
        host={item.unsubscribe.host}
        sender={item.from?.[0]?.name || item.from?.[0]?.email}
        subject={item.subject}
        disabled={rowActions.busy || rowActions.isBusy?.(item)}
      />
    ) : null
  const smartMode = canUseSmart ? inboxMode : 'classic'
  const entries = list.value?.emails ?? []
  const due = dueFollowUps(followUps, followUpNow)
  const dueInInbox = provider === 'gmail' && activeFolder?.role === 'inbox' && !search ? due : []
  const regularEntries = followUpMessageFilter(entries, dueInInbox)
  const inboxGroups = smartMode === 'classic' ? messageGroups(regularEntries) : []
  const smart = smartMode !== 'classic' ? smartGroups(regularEntries, smartMode, rules) : []
  const selectableEntries =
    smartMode === 'classic' ? regularEntries : smart.flatMap(([, items]) => items)
  const selectionScope = JSON.stringify([
    provider,
    accountId,
    queryFolder,
    page,
    search,
    smartMode,
    homeActive,
    showProjects,
    showCode,
    showQa,
    showRevenue,
    showContacts,
    showTasks,
    showDrafts,
    showOutbox,
    showFollowUps,
    compose,
    calendarOpen,
  ])
  const prepareRemoval = useMailRemovalMotion(messageList, selectionScope)
  const selection = useMailSelection({
    scope: selectionScope,
    entries: selectableEntries,
    list: messageList,
    isPending: (item) => mailCache.changes.isBusy(accountId, item),
    disconnecting,
    disconnectingNow,
    keyboardDisabled: compose || calendarOpen,
  })
  const {
    busy: bulkBusy,
    checkedIds,
    checkedEntries,
    actions: bulkActions,
    clear: clearSelection,
  } = selection
  const mailActionBusy = bulkBusy || pendingChanges.length > 0
  const messageFocus = useMessageFocus(messageList, accountId, queryFolder, pendingChanges)
  const { changeSelection, changeMessage } = useMailActions({
    accountId,
    provider,
    writable: account?.isReadOnly === false,
    queryFolder,
    activeFolder,
    folders,
    body: message.value,
    entries,
    selected,
    selection,
    disconnectingNow,
    messageFocus,
    setSelected,
    setNotice,
    canArchive,
    prepareRemoval,
  })
  const rowActions: MessageRowActions | undefined =
    provider === 'gmail' && account?.isReadOnly === false
      ? {
          busy: disconnecting,
          isBusy: (item) => mailCache.changes.isBusy(accountId, item),
          canArchive,
          canTrash: activeFolder?.role !== 'trash',
          run: (action, item) => void changeMessage(action, item),
        }
      : undefined
  const listRowActions: MessageRowActions | undefined = rowActions && {
    ...rowActions,
    contextMenu: (item) => {
      const open = () => chooseMessage(item.id)
      if (!checkedIds.has(item.id) || !checkedEntries.length)
        return nativeMessageMenu(item, rowActions, open)
      return nativeMessageMenu(
        {
          ...item,
          keywords: {
            ...item.keywords,
            $seen: bulkActions.read === 'unread',
            $flagged: bulkActions.star === 'unstar',
          },
        },
        {
          ...rowActions,
          busy:
            disconnecting ||
            checkedEntries.some((entry) => mailCache.changes.isBusy(accountId, entry)),
          run: (action) =>
            void changeSelection(
              action === 'read' ? bulkActions.read : action === 'star' ? bulkActions.star : action,
            ),
        },
        open,
      )
    },
  }
  const reminder = followUps.find((item) => item.id === activeFollowUp || item.emailId === selected)
  const selectedItem = entries.find((item) => item.id === selected)
  const sender = selectedItem ? smartSender(selectedItem) : ''
  const rule = rules.get(sender)
  const readerOpen = compose || !!selected

  function changeRule(changes: SenderRule) {
    if (!sender) return
    setRules((current) => {
      const next = new Map(current)
      const merged = { ...current.get(sender), ...changes }
      if (merged.category !== undefined || merged.priority !== undefined) next.set(sender, merged)
      else next.delete(sender)
      return next
    })
  }
  const canCompose = account?.isReadOnly === false && !compose && !disconnecting && !settingsOpen
  const codexEmail = useContext(CodexEmailBridge)
  const codexControls = useCodexControls()
  const clearEmailScope = codexEmail?.clearEmailScope
  useLayoutEffect(() => () => clearEmailScope?.(), [accountId, clearEmailScope])
  const codexFolder = provider === 'gmail' ? gmailScope.id : folderId
  useCodexMailbox({
    client,
    provider,
    accountId,
    account: account?.name ?? 'Mail account',
    mailboxId: codexFolder,
    folder: folders.find((item) => item.id === codexFolder)?.name ?? 'Mail',
    available: !disconnecting,
    open: (id) => {
      onNavigateMail?.()
      setSettingsSection(null)
      navigation.closePanel()
      chooseMessage(id)
    },
  })
  const readerIdentity = useRef({ accountId, selected, canCompose })
  useLayoutEffect(() => {
    readerIdentity.current = { accountId, selected, canCompose }
    return () => {
      readerIdentity.current = { accountId: '', selected: '', canCompose: false }
    }
  }, [accountId, selected, canCompose])
  useLayoutEffect(() => {
    if (!selected || editingFollowUp !== selected) return
    const editor = followUpEditor.current
    if (!editor) return
    editor.scrollIntoView({ block: 'nearest' })
    editor.querySelector<HTMLElement>('select, input, button')?.focus({ preventScroll: true })
  }, [editingFollowUp, selected])

  useMailShortcuts({
    calendarOpen,
    settingsOpen,
    canSearch: !!folderId && !panel && !compose && !disconnecting,
    canCompose,
    canNavigateList: !compose && !panel && !settingsOpen,
    list: messageList,
    openSettings,
    closeSettings,
    search: () => {
      setSearchOpen(true)
    },
    compose: startCompose,
    trash:
      rowActions?.canTrash && !disconnecting
        ? (focusedId) => {
            if (checkedEntries.length) void changeSelection('trash')
            else {
              const item = entries.find((entry) => entry.id === (focusedId || selected))
              void changeMessage('trash', item)
            }
          }
        : undefined,
    codex: !compose && !disconnecting ? codexControls?.open : undefined,
  })

  function chooseMessage(id: string) {
    setMessageDialog(undefined)
    if (id) clearSelection()
    mailSearch.rememberMessage(id, selected)
    setActiveFollowUp('')
    setEditingFollowUp('')
    setThreadExpansion({ threadKey: '', before: 0, after: 0 })
    setSelected(id)
  }
  async function chooseFollowUp(entry: FollowUp) {
    if (disconnectingNow.current || compose) return
    try {
      const id = await gmailFollowUp.resolve(accountId, entry.id)
      if (disconnectingNow.current) return
      setActiveFollowUp(entry.id)
      setEditingFollowUp('')
      navigation.closePanel()
      setSelected(id)
      setSettingsSection(null)
    } catch {
      setNotice(
        'Could not find the original message for that reminder. The reminder is still saved.',
      )
    }
  }
  const closeMessage = () => chooseMessage('')
  const dismissFollowUp = (id: string) =>
    void followAction(() => gmailFollowUp.dismiss(accountId, id), 'Follow-up marked done.')
  const checkFollowUp = (id: string) =>
    void followAction(
      () => gmailFollowUp.check(accountId, id),
      (next) =>
        next.some((entry) => entry.id === id)
          ? 'No matching reply found yet. The reminder is still saved.'
          : 'A matching reply was found. The reminder is complete.',
    )
  function saveFollowUp(days: number, mode: FollowUpMode) {
    if (!selected) return
    if (reminder) followUp.forgetChecked(reminder.id)
    void followAction(
      () => gmailFollowUp.add(accountId, selected, days, mode),
      'Reminder saved.',
    ).then((saved) => {
      if (
        saved &&
        readerIdentity.current.accountId === accountId &&
        readerIdentity.current.selected === selected
      )
        closeFollowUpEditor()
    })
  }

  function closeFollowUpEditor() {
    setEditingFollowUp('')
    requestAnimationFrame(() => followUpTrigger.current?.focus({ preventScroll: true }))
  }

  function switchFolder(id: string, home = false) {
    onNavigateMail?.()
    setSettingsSection(null)
    setSearchOpen(false)
    clearSearch()
    navigation.openFolder(id, home)
  }
  function switchAccount(id: string) {
    onNavigateMail?.()
    setRules(new Map())
    setActiveProject('')
    setSettingsSection(null)
    setSearchOpen(false)
    clearSearch()
    navigation.switchAccount(id)
  }
  function openPanel(panel: MailPanel) {
    onNavigateMail?.()
    closeMessage()
    setSettingsSection(null)
    if (panel === 'scheduled' || panel === 'follow-ups') {
      switchFolder(inboxFolder?.id ?? '')
    }
    if (
      panel === 'projects' ||
      panel === 'code' ||
      panel === 'code-projects' ||
      panel === 'qa' ||
      panel === 'tasks'
    ) {
      clearSearch()
      setSearchOpen(false)
    }
    navigation.openPanel(panel)
    if (panel === 'drafts') setDraftRevision((value) => value + 1)
  }
  function startCompose(seed?: ComposeSeed) {
    if (!canCompose) return
    onNavigateMail?.()
    navigation.closePanel()
    setSettingsSection(null)
    setNotice('')
    setComposeSeed(seed)
    setComposeEpoch((epoch) => epoch + 1)
    setCompose(true)
  }
  function respond(mode: ResponseMode, source = message.value) {
    if (!canCompose || !source || provider !== 'gmail') return
    setNotice('')
    setComposeSeed(responseDraft(mode, source, messageText(source), when(source.receivedAt)))
    setComposeEpoch((epoch) => epoch + 1)
    setCompose(true)
  }

  function askCodexAbout(source: NativeBody) {
    if (!codexEmail?.enabled || !selected) return
    const isCurrent = () =>
      !disconnectingNow.current &&
      readerIdentity.current.accountId === accountId &&
      readerIdentity.current.selected === selected
    codexEmail.askAbout({
      context: makeCodexEmailContext(
        source.subject ?? '',
        addresses(source.from),
        messageText(source),
      ),
      isCurrent,
      openReply:
        provider === 'gmail' &&
        canCompose &&
        !['drafts', 'junk', 'trash'].includes(activeFolder?.role ?? '')
          ? async (body) => {
              function assertCurrent() {
                if (!isCurrent() || !readerIdentity.current.canCompose) {
                  throw new Error('Reopen the original email before using this reply.')
                }
              }
              assertCurrent()
              if (draftSupport.value === undefined)
                throw new Error('Draft storage is unavailable. Try again in a moment.')
              if (draftSupport.value) {
                const saved = await gmailDrafts.load(accountId)
                if (saved)
                  throw new Error(
                    'You already have a saved draft. Finish or discard it before using this reply.',
                  )
              }
              assertCurrent()
              const seed = responseDraft(
                'reply',
                source,
                messageText(source),
                when(source.receivedAt),
              )
              if (!seed.draft.recipient) throw new Error('This message has no valid reply address.')
              seed.draft.body = body.trim() + seed.draft.body
              setNotice('')
              setComposeSeed(seed)
              setComposeEpoch((epoch) => epoch + 1)
              setCompose(true)
            }
          : undefined,
    })
  }

  async function disconnect() {
    if (selection.isBusy()) return
    if (disconnectingNow.current || sendBusy || compose || mailCache.changes.getSnapshot().length)
      return
    if (scheduledMail.isUpdating()) {
      setNotice('Scheduled mail is updating. Try Disconnect again in a moment.')
      return
    }
    disconnectingNow.current = true
    setDisconnecting(true)
    try {
      await client.disconnect(accountId)
      await mailCache.remove(provider, [accountId])
      const remaining = removeMailAccount(session, accountId)
      if (updateSession) updateSession(remaining)
      else leave()
      if (remaining) {
        navigation.switchAccount(remaining.primaryAccountId)
        setDisconnecting(false)
        disconnectingNow.current = false
      }
    } catch (cause) {
      setNotice(
        provider === 'gmail'
          ? typeof cause === 'string'
            ? cause
            : 'Could not remove your saved Gmail sign-in. Unlock your system credential store and try Disconnect again.'
          : 'Could not confirm disconnection. Close this window to end the session.',
      )
      disconnectingNow.current = false
      setDisconnecting(false)
    }
  }

  function closeMessageDialog() {
    setMessageDialog(undefined)
    requestAnimationFrame(() => optionsTrigger.current?.focus())
  }
  function openSettings(section: SettingsSection = 'accounts') {
    if (compose || disconnectingNow.current) return
    onNavigateMail?.()
    if (!settingsOpen)
      settingsOpener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
    clearEmailScope?.()
    setSettingsSection(section)
  }
  function closeSettings() {
    if (connectingAccount) return
    setAddingAccount(false)
    setSettingsSection(null)
    requestAnimationFrame(() => {
      const opener = settingsOpener.current
      if (opener?.isConnected && opener.getClientRects().length)
        opener.focus({ preventScroll: true })
      else settingsTrigger.current?.focus({ preventScroll: true })
    })
  }
  function openCleanupSettings() {
    setMessageDialog(undefined)
    openSettings('cleanup')
    settingsOpener.current = optionsTrigger.current
  }
  const readerMenu: ContextMenuEntry[] = message.value
    ? [
        ...(provider === 'gmail'
          ? [
              {
                label: 'Reply',
                icon: <Reply size={14} />,
                disabled: !canCompose,
                onSelect: () => respond('reply'),
              },
              {
                label: 'Forward',
                icon: <MailForward size={14} />,
                disabled: !canCompose,
                onSelect: () => respond('forward'),
              },
              { separator: true as const },
            ]
          : []),
        ...nativeMessageMenu(
          message.value,
          rowActions ? { ...rowActions, run: (action) => void changeMessage(action) } : undefined,
        ),
        ...(unsubscribeTarget
          ? [
              { separator: true as const },
              {
                label:
                  openedUnsubscribe.state === 'pending'
                    ? 'Unsubscribing…'
                    : openedUnsubscribe.state === 'accepted'
                      ? 'Unsubscribe request sent'
                      : 'Unsubscribe',
                icon: <MailMinus size={14} />,
                disabled:
                  disconnecting ||
                  account?.isReadOnly !== false ||
                  openedUnsubscribe.state === 'pending' ||
                  openedUnsubscribe.state === 'accepted',
                onSelect: () => {
                  if (!disconnectingNow.current && account?.isReadOnly === false)
                    void openedUnsubscribe.request()
                },
              },
            ]
          : []),
        ...(conversationEnabled || cleanupEnabled || codexEmail?.enabled
          ? [{ separator: true as const }]
          : []),
        ...(conversationEnabled
          ? [
              {
                label: 'Link to project…',
                icon: <Link2 size={14} />,
                disabled: disconnecting,
                onSelect: () => setMessageDialog({ accountId, emailId: selected, kind: 'project' }),
              },
            ]
          : []),
        ...(cleanupEnabled
          ? [
              {
                label: 'Create sender cleanup rule…',
                icon: <Trash2 size={14} />,
                disabled: disconnecting || !message.value.from?.[0]?.email,
                onSelect: () => setMessageDialog({ accountId, emailId: selected, kind: 'cleanup' }),
              },
            ]
          : []),
        ...(codexEmail?.enabled
          ? [
              {
                label: 'Ask Codex about this email',
                icon: <Terminal size={14} />,
                onSelect: () => {
                  if (message.value) askCodexAbout(message.value)
                },
              },
            ]
          : []),
      ]
    : []
  const readerActionDisabled =
    disconnecting ||
    account?.isReadOnly !== false ||
    (!!message.value && mailCache.changes.isBusy(accountId, selectedItem ?? message.value))
  const followUpEditorId = 'reader-follow-up-editor'
  const readerToolbarActions: ReaderToolbarAction[] =
    provider === 'gmail' && message.value
      ? [
          ...(canArchive && selectedItem
            ? [
                {
                  id: 'archive',
                  label: 'Archive',
                  icon: <Archive size={16} aria-hidden />,
                  disabled: readerActionDisabled,
                  onSelect: () => void changeMessage('archive'),
                },
              ]
            : []),
          ...(rowActions?.canTrash
            ? [
                {
                  id: 'trash',
                  label: 'Move to trash',
                  icon: <Trash2 size={16} aria-hidden />,
                  danger: true,
                  disabled: readerActionDisabled,
                  onSelect: () => void changeMessage('trash'),
                },
              ]
            : []),
          {
            id: 'read',
            label: message.value.keywords?.$seen ? 'Mark as unread' : 'Mark as read',
            icon: message.value.keywords?.$seen ? (
              <Mail size={16} aria-hidden />
            ) : (
              <MailOpen size={16} aria-hidden />
            ),
            disabled: readerActionDisabled,
            onSelect: () => void changeMessage('read'),
          },
          ...(draftSupport.value === true
            ? [
                {
                  id: 'follow-up',
                  buttonRef: followUpTrigger,
                  label: reminder ? 'Edit follow-up' : 'Follow up',
                  icon: <Calendar size={16} aria-hidden />,
                  disabled: disconnecting || followUpBusy,
                  expanded: editingFollowUp === selected,
                  controls: editingFollowUp === selected ? followUpEditorId : undefined,
                  onSelect: () =>
                    setEditingFollowUp((value) => (value === selected ? '' : selected)),
                },
              ]
            : []),
        ]
      : []
  const workspaceContext = useContextMenuTrigger(
    [
      {
        label: 'Compose message',
        icon: <SquarePen size={14} />,
        disabled: !canCompose,
        onSelect: () => {
          startCompose()
        },
      },
      {
        label: 'Search mail',
        icon: <Search size={14} />,
        disabled: compose || disconnecting,
        onSelect: () => {
          setSearchOpen(true)
        },
      },
      {
        label: 'Refresh mailbox',
        icon: <RefreshCw size={14} />,
        disabled: disconnecting,
        onSelect: () => setRefresh((n) => n + 1),
      },
    ],
    'Workspace actions',
  )

  return (
    <main
      {...(settingsOpen ? {} : workspaceContext)}
      className="relative flex h-full min-h-0 flex-col bg-sidebar"
    >
      <MailSearchForm search={mailSearch} provider={provider} allMail={gmailScope.all} />
      {settingsSection && (
        <SettingsScreen
          section={settingsSection}
          navigate={setSettingsSection}
          close={closeSettings}
          session={session}
          accountId={accountId}
          provider={provider}
          connectingAccount={connectingAccount}
          selectAccount={(id) => {
            switchAccount(id)
            setSettingsSection('accounts')
          }}
          addAccount={updateSession ? () => setAddingAccount(true) : undefined}
          addAccountDisabled={disconnecting || mailActionBusy || scheduleBusy || cleanup.busy}
          accountSetup={
            addingAccount ? (
              <AddAccountForm
                onPendingChange={setConnectingAccount}
                cancel={() => setAddingAccount(false)}
                connected={async (incoming, kind) => {
                  await mailCache.restore(
                    kind,
                    incoming.accounts.map((item) => item.id),
                  )
                  updateSession?.(mergeMailSession(session, incoming, kind))
                  setAddingAccount(false)
                }}
              />
            ) : undefined
          }
          disconnect={() => void disconnect()}
          disconnectDisabled={
            sendBusy || disconnecting || compose || scheduleBusy || mailActionBusy || cleanup.busy
          }
          disconnecting={disconnecting}
          cleanup={
            cleanupEnabled ? (
              <SenderCleanupPanel
                key={accountId}
                cleanup={cleanup}
                accountName={account?.name || 'this account'}
                embedded
              />
            ) : undefined
          }
        />
      )}
      <div
        hidden={settingsOpen}
        inert={settingsOpen}
        style={settingsOpen ? { display: 'none' } : undefined}
        className={`grid min-h-0 flex-1 ${sidebarCollapsed ? 'grid-cols-[48px_minmax(0,1fr)]' : 'grid-cols-[clamp(230px,19vw,270px)_minmax(0,1fr)]'} gap-1 pr-1.5 py-1.5`}
      >
        <MailSidebar
          session={session}
          provider={provider}
          collapsed={sidebarCollapsed}
          toggleCollapsed={() => setSidebarCollapsed((value) => !value)}
          code={codeNavigation}
          tasks={{ items: workspaceTasks.tasks ?? [], filter: taskFilter, select: setTaskFilter }}
          view={{ accountId, folderId, homeActive, panel, calendarOpen }}
          folderResult={folderResult}
          actions={{
            mail: returnToMail,
            compose: startCompose,
            folder: switchFolder,
            panel: openPanel,
            account: switchAccount,
            calendar: () => {
              clearEmailScope?.()
              openCalendar()
            },
            settings: openSettings,
            addAccount: updateSession
              ? () => {
                  openSettings('accounts')
                  setAddingAccount(true)
                }
              : undefined,
            refresh: () => setRefresh((value) => value + 1),
            disconnect: () => void disconnect(),
          }}
          canCompose={canCompose}
          disabled={compose || disconnecting}
          disconnectDisabled={compose || sendBusy || mailActionBusy || disconnecting}
          refreshDisabled={disconnecting}
          hasDraft={!compose && !!draftResult.value}
          settingsTrigger={settingsTrigger}
        />
        {calendarContent && (
          <div
            hidden={!calendarOpen}
            inert={!calendarOpen}
            style={!calendarOpen ? { display: 'none' } : undefined}
            className="min-h-0 min-w-0"
          >
            {calendarContent({ openTask: openTaskFromCalendar })}
          </div>
        )}
        <div
          hidden={calendarOpen}
          inert={calendarOpen}
          style={calendarOpen ? { display: 'none' } : undefined}
          className={`grid min-h-0 min-w-0 overflow-hidden rounded-lg border border-border-strong bg-background ${readerOpen ? 'grid-cols-[minmax(245px,0.88fr)_minmax(0,1fr)]' : 'grid-cols-1'}`}
        >
          {homeActive && !readerOpen ? (
            <Home
              scope={account?.name || 'Account'}
              messageMenu={(item) =>
                nativeMessageMenu(
                  item,
                  provider === 'gmail' && account?.isReadOnly === false
                    ? {
                        busy: disconnecting,
                        isBusy: (message) => mailCache.changes.isBusy(accountId, message),
                        canArchive: !!inboxFolder,
                        canTrash: true,
                        run: (action, message) =>
                          void changeMessage(action, message, inboxFolder?.id),
                      }
                    : undefined,
                  () => {
                    navigation.messageFolder(inboxFolder?.id ?? '')
                    setPage(0)
                    setSearch('')
                    chooseMessage(item.id)
                  },
                )
              }
              messages={(homeList.value?.emails ?? []).map((message) => {
                const rule = rules.get(smartSender(message))
                return {
                  ...message,
                  isImportant: rule?.priority ?? message.isImportant,
                  smartCategory: rule?.category ?? message.smartCategory,
                }
              })}
              unreadCount={inboxFolder?.unreadEmails}
              loading={
                !homeList.value &&
                !homeList.error &&
                !folderResult.error &&
                (!folderResult.value || !!inboxFolder)
              }
              refreshing={homeList.fetching}
              error={
                folderResult.error
                  ? 'Could not load your folders. Refresh to try again.'
                  : homeList.error
                    ? homeList.errorMessage || 'Could not load your inbox. Refresh to try again.'
                    : folderResult.value && !inboxFolder
                      ? 'This account has no Inbox folder.'
                      : undefined
              }
              reminders={due}
              onOpen={(id) => {
                navigation.messageFolder(inboxFolder?.id ?? '')
                setPage(0)
                setSearch('')
                chooseMessage(id)
              }}
              onInbox={() => switchFolder(inboxFolder?.id ?? '')}
              onRefresh={() => setRefresh((value) => value + 1)}
              onSearch={() => {
                setSearchOpen(true)
              }}
              onCompose={
                canCompose
                  ? () => {
                      setNotice('')
                      setComposeSeed(undefined)
                      setComposeEpoch((value) => value + 1)
                      setCompose(true)
                    }
                  : undefined
              }
              onReminder={(id) => {
                const entry = due.find((item) => item.id === id)
                if (entry) void chooseFollowUp(entry)
              }}
            />
          ) : showDrafts && !compose ? (
            <GmailDraftsPanel
              support={draftSupport.value}
              failed={!!(draftSupport.error || draftResult.error)}
              draft={draftResult.value}
              canCompose={canCompose}
              server={
                gmailDraftFolder ? { open: () => switchFolder(gmailDraftFolder.id) } : undefined
              }
              reopen={() => {
                if (!canCompose) return
                setNotice('')
                setComposeSeed(undefined)
                setComposeEpoch((value) => value + 1)
                setCompose(true)
              }}
              retry={() => {
                if (draftSupport.error) setDraftSupportRevision((value) => value + 1)
                setDraftRevision((value) => value + 1)
              }}
              close={() => navigation.closePanel()}
            />
          ) : showTasks ? (
            <TasksWorkspace
              {...workspaceTasks}
              accountId={accountId}
              projects={projectDirectory.value?.projects ?? []}
              filter={taskFilter}
              setFilter={setTaskFilter}
              openCode={openTaskCode}
              openCalendar={openCalendar}
              openRequest={taskOpenRequest}
            />
          ) : showCode ? (
            <CodeLanding
              {...codeNavigation}
              accountId={accountId}
              view={showRevenue ? 'revenue' : showQa ? 'qa' : codeView}
              changeView={(view) => {
                setCodeLocation(null)
                setCodeView(view)
                openPanel('code')
              }}
              settings={() => openSettings('integrations')}
              scopeRequest={qaScopeRequest}
              scopeHandled={() => setQaScopeRequest(undefined)}
            />
          ) : showContacts ? (
            <ContactsDirectory
              gmailAccountId={provider === 'gmail' ? accountId : undefined}
              close={() => navigation.closePanel()}
              compose={
                canCompose
                  ? (recipient) => {
                      setNotice('')
                      setComposeSeed({ mode: 'new', draft: { ...blankGmailDraft(), recipient } })
                      setComposeEpoch((epoch) => epoch + 1)
                      navigation.closePanel()
                      setCompose(true)
                    }
                  : undefined
              }
            />
          ) : (
            <>
              {showProjects && (
                <ProjectsPanel
                  key={accountId}
                  scope={panel === 'code-projects' ? 'code' : 'mail'}
                  revision={projectRevision}
                  accountId={accountId}
                  activeId={activeProject}
                  onSelect={(id) => {
                    if (id !== activeProject) closeMessage()
                    setActiveProject(id)
                  }}
                  onOpen={chooseMessage}
                  onWorkspaceOpen={closeMessage}
                  onDirectoryChange={(directory) => {
                    void mailCache.client
                      .cancelQueries({ queryKey: directoryKey, exact: true })
                      .then(() => mailCache.client.setQueryData(directoryKey, directory))
                  }}
                  onRepositoryOpen={(projectId, repositoryId) =>
                    selectCode({ projectId, repositoryId })
                  }
                  openIntegrations={() => openSettings('integrations')}
                />
              )}
              <MailboxPane
                provider={provider}
                title={title}
                folderId={folderId}
                activeFolder={activeFolder}
                showProjects={showProjects}
                readerOpen={readerOpen}
                list={list}
                loading={mailListPending}
                refreshingMail={refreshingMail}
                disconnecting={disconnecting}
                searchController={mailSearch}
                inbox={{
                  enabled: canUseSmart,
                  mode: smartMode,
                  selectedMode: inboxMode,
                  chooseMode: (mode) => {
                    navigation.closePanel()
                    closeMessage()
                    setInboxMode(mode)
                  },
                  auxiliary:
                    provider === 'gmail' && draftSupport.value === true
                      ? {
                          active: showFollowUps ? 'follow-ups' : showOutbox ? 'scheduled' : null,
                          choose: openPanel,
                          dueCount: due.length,
                          queuedCount,
                          disabled: compose || disconnecting,
                        }
                      : undefined,
                  smart,
                  dates: inboxGroups,
                }}
                selection={selection}
                actions={listRowActions}
                selected={selected}
                chooseMessage={chooseMessage}
                rowUnsubscribe={rowUnsubscribe}
                canArchive={canArchive}
                scope={JSON.stringify([accountId, page])}
                changeSelection={(action) => void changeSelection(action)}
                refresh={() => setRefresh((value) => value + 1)}
                listRef={messageList}
                folderState={
                  folderResult.value && !queryFolder
                    ? 'empty'
                    : folderResult.error && !folderResult.value
                      ? 'error'
                      : undefined
                }
                inboxPanel={
                  showFollowUps ? (
                    <FollowUpList
                      full
                      embedded
                      entries={followUps}
                      now={followUpNow}
                      choose={(entry) => void chooseFollowUp(entry)}
                      done={dismissFollowUp}
                      check={checkFollowUp}
                      busy={followUpBusy}
                      note={followUpNote}
                    />
                  ) : showOutbox ? (
                    <ScheduledOutbox
                      embedded
                      entries={scheduleEntries}
                      cancel={(id) => void scheduledMail.cancel(id)}
                      remove={(id) => void scheduledMail.remove(id)}
                      reconcile={(id) => void scheduledMail.reconcile(id)}
                      busy={scheduleBusy}
                      ready={scheduleReady}
                      error={scheduleError}
                    />
                  ) : undefined
                }
                reminders={
                  dueInInbox.length > 0 ? (
                    <FollowUpList
                      entries={dueInInbox}
                      now={followUpNow}
                      choose={(entry) => void chooseFollowUp(entry)}
                      done={dismissFollowUp}
                      busy={followUpBusy}
                    />
                  ) : undefined
                }
              />
              {compose ? (
                identities.value && draftReady ? (
                  <Composer
                    client={client}
                    accountId={accountId}
                    identities={identities.value}
                    gmailMode={provider === 'gmail'}
                    scheduleMessage={
                      provider === 'gmail' && draftSupport.value === true ? addScheduled : undefined
                    }
                    seed={composeSeed}
                    loadedDraft={provider === 'gmail' ? draftResult.value : undefined}
                    close={() => {
                      setCompose(false)
                      setDraftRevision((value) => value + 1)
                    }}
                    busyChange={setSendBusy}
                    onSent={(text) => {
                      setNotice(text)
                      setCompose(false)
                      setDraftRevision((value) => value + 1)
                      setRefresh((n) => n + 1)
                    }}
                  />
                ) : (
                  <section className="p-5">
                    <p className={muted}>
                      {draftSupport.error || draftResult.error
                        ? 'Could not load your local draft. Close and reopen Compose to retry.'
                        : identities.error
                          ? 'No sending identities could be loaded.'
                          : 'Opening composer…'}
                    </p>
                    <button
                      className={button + ' mt-3'}
                      onClick={() => {
                        setCompose(false)
                        setDraftRevision((value) => value + 1)
                      }}
                    >
                      Close compose
                    </button>
                  </section>
                )
              ) : selected ? (
                <NativeReader
                  accountId={accountId}
                  selected={selected}
                  selectedItem={selectedItem}
                  provider={provider}
                  message={message}
                  conversation={conversation}
                  conversationEnabled={conversationEnabled}
                  thread={thread}
                  sent={timeline.anchorSent}
                  loadThreadMessages={loadThreadMessages}
                  onRespond={provider === 'gmail' && canCompose ? respond : undefined}
                  toolbarActions={readerToolbarActions}
                  readerMenu={readerMenu}
                  optionsTrigger={optionsTrigger}
                  closeLabel={
                    showProjects
                      ? 'Back to project'
                      : search
                        ? 'Back to search results'
                        : 'Close message'
                  }
                  closeMessage={closeMessage}
                >
                  {message.value && (
                    <>
                      {canUseSmart && sender && smartMode !== 'classic' && (
                        <div className="mt-2 grid gap-2 rounded-md border border-border-strong p-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                              Sender category
                              <Select
                                aria-label="Sender category"
                                className="h-8 w-auto min-w-36 bg-surface"
                                value={rule?.category ?? ''}
                                onValueChange={(next) => {
                                  const category = smartCategories.find((value) => value === next)
                                  changeRule({ category })
                                }}
                                options={[
                                  { value: '', label: 'Automatic' },
                                  ...smartCategories.map((category) => ({
                                    value: category,
                                    label: smartSections[category][0],
                                  })),
                                ]}
                              />
                            </label>
                            <button
                              type="button"
                              className={button + ' text-xs'}
                              aria-pressed={rule?.priority ?? selectedItem?.isImportant ?? false}
                              onClick={() =>
                                changeRule({
                                  priority: !(rule?.priority ?? selectedItem?.isImportant),
                                })
                              }
                            >
                              Priority sender
                            </button>
                            {rule && (
                              <button
                                type="button"
                                className="text-xs text-primary hover:underline"
                                onClick={() =>
                                  changeRule({ category: undefined, priority: undefined })
                                }
                              >
                                Reset sender rules
                              </button>
                            )}
                          </div>
                          <p className="text-[10px] text-muted">
                            Applies for this session. Does not change Gmail labels.
                          </p>
                        </div>
                      )}
                      {reminder && (
                        <p className="mt-1 text-xs text-muted">
                          {reminder.mode === 'waiting_reply' ? 'Waiting for reply' : 'Follow up'} ·{' '}
                          {new Date(reminder.dueAt).toLocaleDateString()}
                        </p>
                      )}
                      {provider === 'gmail' &&
                        draftSupport.value === true &&
                        editingFollowUp === selected && (
                          <div ref={followUpEditor} id={followUpEditorId}>
                            <FollowUpEditor
                              key={selected}
                              current={reminder}
                              sentFolder={
                                activeFolder?.role === 'sent' || reminder?.mode === 'waiting_reply'
                              }
                              busy={followUpBusy}
                              save={saveFollowUp}
                              cancel={closeFollowUpEditor}
                            />
                          </div>
                        )}
                    </>
                  )}
                </NativeReader>
              ) : null}
            </>
          )}
        </div>
      </div>
      <footer
        aria-label="Mail status and pagination"
        className="flex min-h-10 shrink-0 items-center gap-3 border-t border-border-strong/65 bg-sidebar px-4 py-1"
      >
        <MailActivityStatus
          activity={mailCache.activity}
          accountId={accountId}
          notice={notice}
          dismissNotice={() => setNotice('')}
          fallback={
            folderResult.error || (homeActive ? homeList.error : list.error)
              ? (homeActive ? homeList.value : list.value)
                ? 'Saved messages · Refresh unavailable'
                : 'Mail unavailable · Try Refresh'
              : refreshingMail
                ? (homeActive ? homeList.value : list.value)
                  ? 'Refreshing mail…'
                  : 'Loading mail…'
                : 'Ready'
          }
          refresh={() => setRefresh((value) => value + 1)}
          refreshing={homeActive ? homeList.fetching : list.fetching}
        />
        {!settingsOpen &&
          !calendarOpen &&
          folderId &&
          (!homeActive || readerOpen) &&
          !showProjects &&
          !showRevenue &&
          !showCode &&
          !showQa &&
          !showContacts &&
          !showDrafts &&
          !showOutbox &&
          !showFollowUps && (
            <nav aria-label="Message pages" className="flex shrink-0 items-center gap-1.5">
              <button
                className="rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-hover disabled:opacity-40 focus-visible:outline-2"
                disabled={page === 0}
                onClick={() => {
                  setPage((n) => Math.max(0, n - 1))
                  mailSearch.forgetReturn()
                  if (messageList.current) messageList.current.scrollTop = 0
                  closeMessage()
                }}
              >
                <ChevronLeft size={14} className="inline-block" aria-hidden /> Previous
              </button>
              <span
                className="mr-2 hidden gap-1 text-[10px] text-faint xl:inline-flex"
                title="J and K navigate; Enter opens a message"
              >
                <kbd className="rounded border border-border bg-raised px-1">J</kbd>
                <kbd className="rounded border border-border bg-raised px-1">K</kbd> Navigate
              </span>
              <span className="text-xs text-muted">Page {page + 1}</span>
              <button
                className="rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-hover disabled:opacity-40 focus-visible:outline-2"
                disabled={
                  !list.value?.emails.length ||
                  (list.value.total != null
                    ? (page + 1) * pageSize >= list.value.total
                    : list.value.emails.length < pageSize)
                }
                onClick={() => {
                  setPage((n) => n + 1)
                  mailSearch.forgetReturn()
                  if (messageList.current) messageList.current.scrollTop = 0
                  closeMessage()
                }}
              >
                Next <ChevronRight size={14} className="inline-block" aria-hidden />
              </button>
            </nav>
          )}
      </footer>
      {messageDialog?.accountId === accountId &&
        messageDialog.emailId === selected &&
        message.value &&
        !compose &&
        (messageDialog.kind === 'project' ? (
          <ProjectLinkDialog
            key={accountId + ':' + selected}
            accountId={accountId}
            emailId={selected}
            subject={message.value.subject ?? ''}
            close={closeMessageDialog}
            onLinked={(name) => {
              setNotice('Conversation linked to ' + name + '.')
              setProjectRevision((value) => value + 1)
            }}
          />
        ) : cleanupEnabled ? (
          <SenderCleanupDialog
            key={accountId + ':' + selected}
            cleanup={cleanup}
            initialSender={message.value.from?.[0]?.email ?? ''}
            accountName={account?.name || 'this account'}
            close={closeMessageDialog}
            onSaved={(sender) => setNotice('Sender cleanup rule created for ' + sender + '.')}
            manage={openCleanupSettings}
          />
        ) : null)}
    </main>
  )
}
