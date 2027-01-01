import { useQuery } from '@tanstack/react-query'
import { IconButton, Select, useContextMenuTrigger, type ContextMenuEntry } from '@inlark/ui'
import {
  Archive,
  ArrowDown,
  BadgeCheck,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Eye,
  FolderInput,
  Link2,
  MailForward,
  Mail,
  MailMinus,
  MailOpen,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  SlidersHorizontal,
  SquarePen,
  Terminal,
  Trash2,
  X,
} from '@inlark/ui/icons'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { useBeforeRestart } from '../../before-restart'
import { lazyScreen, preloadScreens } from '../../lazy-screen'
import { GmailDraftsPanel } from '../../GmailDraftsPanel'
import { MailActivityStatus, MailProblem } from '../../MailActivityStatus'
import { nativeMessageMenu, type MessageRowActions } from '../../NativeMessageRow'
import { ProjectLinkDialog, ProjectsPanel, projectCommands } from '../../Projects'
import { forgetSavedPreference, useSavedPreference } from '../../saved-preference'
import { SenderCleanupDialog, SenderCleanupPanel, useSenderCleanup } from '../../SenderCleanup'
import { cleanupIn } from '../../use-sender-cleanup'
import { CodexEmailBridge, makeCodexEmailContext } from '../../codex-email'
import { useCodexControls } from '../../CodexControls'
import { gmailSearchFolder } from '../../gmail-search'
import {
  nativeInboxWindow,
  nativeMailKeys,
  nativeMailRefreshInterval,
  nativeMailPageReserve,
  savedSearchPrefix,
  nativeMailPageSize,
  nativeMailScope,
} from '../../native-mail-cache'
import { useDelayedPending } from '../../use-remote-resource'
import { useMailRemovalMotion } from '../../use-mail-removal-motion'
import {
  type FollowUp,
  type FollowUpMode,
  type GmailDraft,
  type StoredDraft,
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
import { ElsewhereResults } from '../../elsewhere/ElsewhereResults'
import { wordsElsewhere } from '../../elsewhere/find'
import { JiraAlerts } from '../../jira/JiraAlerts'
import type { FoundEmail, NotesOutside } from '../../notes/outside'
import { CatchUp, catchUpPreference } from '../catch-up/CatchUp'
import { useMailAlertsOn } from '../alerts/alert-setting'
import { useMailAlerts } from '../alerts/useMailAlerts'
import { useParcelAlerts } from '../alerts/useParcelAlerts'
import { mailNotchAlert, mailNotchId } from '../alerts/notch-alert'
import { useNotch } from '../../notch/runtime'
import { AccountLine } from '../accounts/AccountBadge'
import { AddAccountForm } from '../accounts/AddAccountForm'
import {
  accountOf,
  combinedAccountId,
  gmailAccounts,
  mailboxSession,
  splitId,
} from '../combined-ids'
import { composeFromPreference } from '../accounts/combined-preferences'
import { mergeMailSession, removeMailAccount } from '../accounts/sessions'
import { useFollowUps } from '../follow-ups/useFollowUps'
import { useHeldUnread } from '../inbox/useHeldUnread'
import { ReaderPlaceholder } from '../reader/ReaderPlaceholder'
import {
  fromPerson,
  chosenPeople,
  matchingPeople,
  peopleSearchQuery,
  searchGroups,
  searchWords,
  type SearchScope,
} from '../search/people-search'
import { useSideBySide } from './useSideBySide'
import { MailboxPane } from '../inbox/MailboxPane'
import { useMailActions } from '../inbox/useMailActions'
import { useMailSelection } from '../inbox/useMailSelection'
import { useMessageFocus } from '../inbox/useMessageFocus'
import { MailSidebar } from '../navigation/MailSidebar'
import { useSidebarDrawer } from '../navigation/useSidebarDrawer'
import { SidebarButton, WorkspaceTopBar } from '../navigation/WorkspaceTopBar'
import type { MailPanel } from '../navigation/navigation-state'
import { useMailNavigation } from '../navigation/useMailNavigation'
import { continuousPage } from '../inbox/continuous-list'
import { precacheNativeMessages, queryRecentNativeMessages } from '../precache'
import { useMailPreloadCount } from '../preload-count'
import { useMailShortcuts } from '../navigation/useMailShortcuts'
import { NativeReader } from '../reader/NativeReader'
import type { ReaderToolbarAction } from '../reader/ReaderToolbar'
import { ClearSenderDialog } from '../senders/ClearSenderDialog'
import { SendersView } from '../senders/SendersView'
import { useSenders } from '../senders/useSenders'
import { useScheduledMail } from '../scheduled/useScheduledMail'
import { useMailSearch } from '../search/useMailSearch'
import { MailSearchForm } from '../search/MailSearchForm'
import { savedQuery } from '../search/saved-search'
import { Marked } from '../search/MatchLine'
import { PeopleLine, SavedReach } from '../search/SearchLines'
import { savedMailReach, useSavedMailStatus } from '../search/useSavedMail'

import {
  smartModes,
  smartSender,
  unreadGroups,
  type SenderRule,
  type SmartMode,
} from '../../smart-inbox'

import { responseDraft, savedReply, type ComposeSeed, type ResponseMode } from '../../mail-actions'

import { FollowUpEditor, FollowUpList } from '../../FollowUpControls'
import { dueFollowUps, followUpMessageFilter } from '../../follow-up'
import {
  conversationPageSize,
  conversationTimeline,
  visibleConversation,
} from '../../gmail-conversation'

import { NativeComposer as Composer, type HeldMessage } from '../compose/NativeComposer'
import { recipientSuggestions } from '../compose/recipients'
import { forgetHeldMessage, noteHeldMessage, takeUnsentNotice } from '../compose/unsent-notice'
import { button, muted } from '../controls'
import { addresses, messageText, when } from '../formatting'
import { RowUnsubscribeButton } from '../inbox/RowUnsubscribeButton'
import { SortingLine } from '../inbox/ImportantInbox'
import { useAnswers } from '../answers/useAnswers'
import { actionReason, importantWindow, placeMessage } from '../inbox/importance'
import {
  senderRulesPreference,
  useCorrespondents,
  useImportantInbox,
  useSenderRules,
} from '../inbox/useImportantInbox'
import { blankGmailDraft, chooseFolder, messageGroups } from '../model'
import { useCachedRemote, useRemote } from '../queries'
import { useNativeMailCache, useNativeMailServices } from '../runtime'
import { ScheduledOutbox } from '../scheduled/ScheduledOutbox'
import type { SettingsSection } from '../settings/SettingsScreen'
import { useInboxStyle } from '../settings/inbox-style'
import { EditTopicDialog, TrackDialog } from '../tracking/TrackDialog'
import { TrackedLine, type TrackingView } from '../tracking/TrackingSection'
import {
  threadKeyOf,
  visibleTopicRows,
  type TrackedRow,
  type TrackedTopic,
} from '../tracking/tracking'
import { trackingPreference, useTracking } from '../tracking/useTracking'
import { useUnsubscribe } from '../use-unsubscribe'
import { useCodexMailbox } from '../use-codex-mailbox'
import type { CalendarRequest } from '../../calendar'

// Mail opens first; everything else loads once it is on screen.
const JiraWorkspace = lazyScreen(() =>
  import('../../jira/JiraWorkspace').then((m) => m.JiraWorkspace),
)
const NotesWorkspace = lazyScreen(() =>
  import('../../notes/NotesWorkspace').then((m) => m.NotesWorkspace),
)
const RaindropWorkspace = lazyScreen(() =>
  import('../../raindrop/RaindropWorkspace').then((m) => m.RaindropWorkspace),
)
const ZephyrWorkspace = lazyScreen(() =>
  import('../../zephyr/ZephyrWorkspace').then((m) => m.ZephyrWorkspace),
)
const ContactsDirectory = lazyScreen(() =>
  import('../../ContactsDirectory').then((m) => m.ContactsDirectory),
)
const SettingsScreen = lazyScreen(() =>
  import('../settings/SettingsScreen').then((m) => m.SettingsScreen),
)

type Provider = NativeMailProvider
/**
 * A list with when it was asked for. Joining pages compares how recent each one is, and saved
 * data also changes on local edits such as a star, which say nothing about which rows it holds.
 */
/** Whether a saved list, as the provider returned it, reaches the end of its list. */
const endsList = (list: NativeList) =>
  list.total != null && list.position + list.emails.length >= list.total
async function requested(load: () => Promise<NativeList>): Promise<NativeList> {
  const requestedAt = Date.now()
  return { ...(await load()), requestedAt }
}
const pageSize = nativeMailPageSize
const noMessages: NativeMessage[] = []
/** Results whose text is fetched ahead, for the matching words in each row and to open at once. */
const searchPreload = 10
/** Emails read ahead for the answer in their row, past those read ahead to open quickly. */
const answerPreload = 50
/** What a composer was opened with. A message on its way out keeps it wherever the user goes. */
type ComposerSource = Pick<
  ComponentProps<typeof Composer>,
  | 'client'
  | 'accountId'
  | 'draftAccount'
  | 'draftId'
  | 'identities'
  | 'gmailMode'
  | 'seed'
  | 'loadedDraft'
>
type SavedDraft = StoredDraft & { accountId: string }
/** What to write: an answer or a message to someone, a draft to go on with, or neither. */
type ComposeRequest = { seed?: ComposeSeed; saved?: { accountId: string; id: string } }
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
  calendarContent?: () => ReactNode
  onNavigateMail?: () => void
}) {
  useEffect(() => preloadScreens(), [])
  const mailCache = useNativeMailCache()
  const services = useNativeMailServices()
  const { gmail, drafts: gmailDrafts, followUp: gmailFollowUp } = services
  const projects = services.projects ?? projectCommands
  // What is on screen can be several accounts at once. Connecting and removing still go by one.
  const mailboxes = useMemo(() => mailboxSession(session), [session])
  const navigation = useMailNavigation(mailboxes)
  const selectedAccount =
    mailboxes.accounts.find((item) => item.id === navigation.state.accountId) ??
    mailboxes.accounts.find((item) => item.id === mailboxes.primaryAccountId) ??
    mailboxes.accounts[0]!
  const accountId = selectedAccount.id
  const combined = accountId === combinedAccountId
  /** The accounts whose mail is on screen. */
  const members = useMemo(
    () => (combined ? gmailAccounts(session) : [selectedAccount]),
    [combined, session, selectedAccount],
  )
  const ownAddresses = useMemo(() => members.map(({ name }) => name), [members])
  /** The account an email is in, by its id. */
  const memberFor = (id: string) =>
    combined ? members.find((member) => member.id === accountOf(id)) : selectedAccount
  const { folder, page, selected, panel } = navigation.state
  const provider = selectedAccount.provider ?? defaultProvider
  const client = clientForProvider?.(provider) ?? defaultClient
  const { setPage, selectMessage: setSelected } = navigation
  const showOutbox = panel === 'scheduled'
  const showFollowUps = panel === 'follow-ups'
  const showProjects = panel === 'projects'
  const showContacts = panel === 'contacts'
  const showNotes = panel === 'notes'
  const showRaindrop = panel === 'raindrop'
  const showJira = panel === 'jira'
  const showZephyr = panel === 'zephyr'
  const showDrafts = panel === 'drafts'
  const catchUpOpen = panel === 'catch-up'
  const messageList = useRef<HTMLDivElement>(null)
  const [inboxMode, setInboxMode] = useSavedPreference<SmartMode>(
    'workspace',
    'inbox-view',
    'important',
    (value): value is SmartMode => smartModes.some((mode) => mode === value),
  )
  const { rules, change: changeSenderRule } = useSenderRules(accountId)
  const [refresh, setRefresh] = useState(0)
  const mailArea = useRef<HTMLDivElement>(null)
  const sideBySide = useSideBySide(mailArea)
  const [chosenScope, setSearchScope] = useState<SearchScope>('people')
  /** How many matches People looks through. */
  const [searchDepth, setSearchDepth] = useState(importantWindow)
  /** Leaves out the copy on this device, once it didn't have what was looked for. */
  const [askGmail, setAskGmail] = useState(false)
  const [compose, setCompose] = useState(false)
  const [composeSeed, setComposeSeed] = useState<ComposeSeed>()
  const [composeAccount, setComposeAccount] = useState('')
  /** The draft being gone on with. Without one, the message gets a new id. */
  const [composeDraftId, setComposeDraftId] = useState<string>()
  /** Where the composer's draft is. A new message can move to another account from there. */
  const draftAccount = combined ? composeAccount || members[0]!.id : accountId
  const [lastFrom, setLastFrom] = useSavedPreference(
    combinedAccountId,
    composeFromPreference,
    '',
    (value): value is string => typeof value === 'string',
  )
  const mailSearch = useMailSearch({
    provider,
    list: messageList,
    readerOpen: compose || !!selected,
    onApply: (typing) => {
      if (panel) navigation.openFolder(folderId)
      setPage(0)
      // The next letter keeps to where this search is looking.
      if (!typing || !search) setSearchScope('people')
      setSearchDepth(importantWindow)
      setAskGmail(false)
      // Beside the list, the open email stays while looking for another one.
      if (!split) closeMessage()
    },
  })
  const { query: search, clear: clearSearch } = mailSearch
  const pendingChanges = useSyncExternalStore(
    mailCache.changes.subscribe,
    mailCache.changes.getSnapshot,
  )
  const [composeEpoch, setComposeEpoch] = useState(0)
  /** The message being sent, or back on screen after undo or a failure. */
  const [outgoing, setOutgoing] = useState<{ source: ComposerSource; leaving: boolean }>()
  const held = useRef<{ message: HeldMessage; activityId: number } | null>(null)
  /** A composer asked for while the last message was still going out. */
  const composeNext = useRef<(ComposeRequest & { accountId: string }) | null>(null)
  const [sendBusy, setSendBusy] = useState(false)
  /** The room under an open email for the reply being written to it. */
  const [replySlot, setReplySlot] = useState<HTMLElement | null>(null)
  const leaveComposer = useRef<(() => Promise<boolean>) | null>(null)
  const [notice, showNotice] = useState('')
  const [problem, setProblem] = useState('')
  /** Confirms something in the status line, and clears the last problem. */
  const setNotice = useCallback((text: string) => {
    showNotice(text)
    setProblem('')
  }, [])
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
  const [clearingSender, setClearingSender] = useState<{ address: string; name: string }>()
  /** Emails about to be tracked, or the topic being edited. */
  const [trackDialog, setTrackDialog] = useState<
    { accountId: string } & ({ messages: NativeMessage[] } | { topicId: string })
  >()
  const optionsTrigger = useRef<HTMLButtonElement>(null)
  const followUpTrigger = useRef<HTMLButtonElement>(null)
  const followUpEditor = useRef<HTMLDivElement>(null)
  const settingsTrigger = useRef<HTMLButtonElement>(null)
  const [activeProject, setActiveProject] = useState('')
  const [projectRevision, setProjectRevision] = useState(0)
  function returnToMail() {
    onNavigateMail?.()
    closeMessage()
    navigation.closePanel()
  }
  const [draftRevision, setDraftRevision] = useState(0)
  /** The contact a note led to. */
  const [contactShown, setContactShown] = useState('')
  const [draftSupportRevision, setDraftSupportRevision] = useState(0)
  const [editingFollowUp, setEditingFollowUp] = useState('')
  const [activeFollowUp, setActiveFollowUp] = useState('')
  const account = mailboxes.accounts.find((a) => a.id === accountId)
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
  const readerOpen = compose || !!selected
  /** The list and the open email share the screen. Other screens, and small windows, take it all. */
  const split =
    sideBySide &&
    !showProjects &&
    !showContacts &&
    !showNotes &&
    !showRaindrop &&
    !showJira &&
    !showZephyr &&
    !showFollowUps &&
    !showOutbox &&
    !catchUpOpen &&
    !(showDrafts && !compose)
  const preloadCount = useMailPreloadCount()
  const recentListLimit = Math.max(pageSize, preloadCount)
  // Grouping needs more of the inbox than one page of rows.
  const inboxWindow = Math.max(
    nativeInboxWindow(preloadCount),
    provider === 'gmail' && inboxMode === 'important' ? importantWindow : 0,
  )
  /** A list page saved under another window size, so a resize never hides saved mail offline. */
  const savedListPage = (folderId: string, listPage: number, size: number, query: string) => () => {
    const saved = mailCache.client
      .getQueryCache()
      .findAll({
        queryKey: nativeMailScope(provider, accountId),
        predicate: ({ queryKey: key, state }) =>
          key[3] === 'list' &&
          key[4] === folderId &&
          key[5] === listPage &&
          key[6] !== size &&
          key[7] === query &&
          state.data !== undefined,
      })
      .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)[0]
    return saved?.state.data as NativeList | undefined
  }
  const alertsOn = useMailAlertsOn()
  const notch = useNotch()
  const fetchedInbox = useCachedRemote<NativeList>(
    nativeMailKeys.list(provider, accountId, inboxFolder?.id ?? '', 0, inboxWindow, ''),
    () =>
      requested(() => queryRecentNativeMessages(client, accountId, inboxFolder!.id, inboxWindow)),
    !!inboxFolder && !disconnecting,
    true,
    savedListPage(inboxFolder?.id ?? '', 0, inboxWindow, ''),
    alertsOn && provider === 'gmail',
  )
  const inboxPage = fetchedInbox.value
  const visibleInbox = useMemo(
    () =>
      inboxPage && inboxPage.emails.length > recentListLimit
        ? { ...inboxPage, emails: inboxPage.emails.slice(0, recentListLimit) }
        : inboxPage,
    [inboxPage, recentListLimit],
  )
  const inboxList = { ...fetchedInbox, value: visibleInbox }
  const folderId = chooseFolder(folders, folder)
  const gmailScope = gmailSearchFolder(folders, folderId)
  const gmailSearching = provider === 'gmail' && !!search
  const { person, sender: fromFilter } = mailSearch.applied.filters
  // Naming someone already says whose mail to look for.
  const scoped = gmailSearching && !person && !fromFilter.trim()
  const peopleSearch = scoped && chosenScope === 'people'
  const savedMail = useSavedMailStatus(provider === 'gmail' && !disconnecting)
  const savedReach =
    provider === 'gmail' && services.saved && gmailScope.all
      ? savedMailReach(
          savedMail,
          members.map(({ id }) => id),
        )
      : 'none'
  /** Whether the copy on this device can answer this search at all. */
  const savedAnswers = useMemo(
    () => savedReach !== 'none' && gmailSearching && !!savedQuery(search),
    [savedReach, gmailSearching, search],
  )
  // Until everything is saved, a search that was asked for goes to Gmail, which has all of it.
  const searchSaved =
    savedAnswers && !askGmail && (mailSearch.applied.live || savedReach === 'whole')
  const savedKeySearch = `${savedSearchPrefix}${peopleSearch ? 'people:' : ''}${search}`
  /** The search as Gmail runs it, or as the copy on this device does. */
  const listSearch = searchSaved
    ? savedKeySearch
    : peopleSearch
      ? peopleSearchQuery(search)
      : search
  const queryFolder = gmailSearching ? gmailScope.id : folderId
  // The first Inbox page is the shared Inbox window, so it is requested once.
  const listWindow = (listPage: number) =>
    peopleSearch
      ? searchDepth
      : listPage === 0 && !search && queryFolder === inboxFolder?.id
        ? inboxWindow
        : pageSize + nativeMailPageReserve
  const listKey = (listPage: number) =>
    nativeMailKeys.list(
      provider,
      accountId,
      queryFolder,
      listPage,
      listWindow(listPage),
      listSearch,
    )
  const loadSaved = (listPage: number) =>
    requested(() =>
      services.saved!.search(
        accountId,
        {
          ...savedQuery(search)!,
          ...(peopleSearch ? { people: chosenPeople(rules) } : {}),
        },
        peopleSearch ? 0 : listPage * pageSize,
        listWindow(listPage),
      ),
    )
  const loadListPage = (listPage: number) =>
    requested(() =>
      searchSaved
        ? loadSaved(listPage)
        : peopleSearch
          ? queryRecentNativeMessages(client, accountId, queryFolder, searchDepth, listSearch)
          : listPage === 0 && !search && queryFolder === inboxFolder?.id
            ? queryRecentNativeMessages(client, accountId, queryFolder, inboxWindow)
            : client.query(
                accountId,
                queryFolder,
                listPage * pageSize,
                listWindow(listPage),
                search || undefined,
              ),
    )
  const requestedList = useCachedRemote<NativeList>(
    listKey(page),
    () => loadListPage(page),
    !!queryFolder && !disconnecting,
    true,
    savedListPage(queryFolder, page, listWindow(page), listSearch),
    false,
    // The last results stay until the next letter's are here, so the list never blinks.
    searchSaved
      ? (key) => key[3] === 'list' && String(key[7]).startsWith(savedSearchPrefix)
      : undefined,
  )
  // Something to look at while Gmail searches, or when it can't be reached.
  const meanwhile = useCachedRemote<NativeList>(
    nativeMailKeys.list(provider, accountId, queryFolder, page, listWindow(page), savedKeySearch),
    () => loadSaved(page),
    savedAnswers && !searchSaved && !!queryFolder && !disconnecting,
  )
  const fetchedList =
    savedAnswers && !searchSaved && !requestedList.value && meanwhile.value
      ? { ...requestedList, value: meanwhile.value, fetchedCount: meanwhile.fetchedCount }
      : requestedList
  const fetchedPage = fetchedList.value
  // Earlier pages' saved windows shape this one, so follow them as they load or change.
  const [savedListsRevision, savedListsChanged] = useReducer((count: number) => count + 1, 0)
  useEffect(
    () =>
      mailCache.client.getQueryCache().subscribe((event) => {
        // Only saved data matters here; observer and fetch-status events would loop renders.
        const dataChanged =
          event.type === 'removed' ||
          (event.type === 'added' && event.query.state.data !== undefined) ||
          (event.type === 'updated' &&
            (event.action.type === 'success' || event.action.type === 'setState'))
        const key = event.query.queryKey
        if (
          dataChanged &&
          key[0] === 'native-mail' &&
          key[1] === provider &&
          key[2] === accountId &&
          key[3] === 'list' &&
          key[4] === queryFolder &&
          key[7] === listSearch &&
          typeof key[5] === 'number' &&
          key[5] < page
        )
          savedListsChanged()
      }),
    [mailCache, provider, accountId, queryFolder, listSearch, page],
  )
  const visiblePage = useMemo(() => {
    const windows = mailCache.client
      .getQueryCache()
      .findAll({
        queryKey: nativeMailScope(provider, accountId),
        predicate: ({ queryKey: key, state }) =>
          key[3] === 'list' &&
          key[4] === queryFolder &&
          key[7] === listSearch &&
          typeof key[5] === 'number' &&
          key[5] < page &&
          state.data !== undefined,
      })
      .map((query) => {
        const fetched = query.state.data as NativeList
        return {
          page: query.queryKey[5] as number,
          shown: mailCache.changes.project(query.queryKey, fetched),
          fetched: fetched.emails.length,
          updatedAt: fetched.requestedAt ?? query.state.dataUpdatedAt,
          endsList: endsList(fetched),
        }
      })
    const current = fetchedPage && {
      page,
      shown: fetchedPage,
      fetched: fetchedList.fetchedCount ?? fetchedPage.emails.length,
      updatedAt: fetchedPage.requestedAt ?? fetchedList.updatedAt,
      endsList: fetchedList.endsList ?? false,
    }
    // Before this page loads, the pages before it often already hold its rows: show those now.
    const shown =
      continuousPage(current ? [...windows, current] : windows, page, pageSize) ?? fetchedPage
    if (!shown) return shown
    return shown.emails.length > pageSize
      ? { ...shown, emails: shown.emails.slice(0, pageSize) }
      : shown
    // The revision stands for the earlier windows read from the cache.
  }, [
    fetchedPage,
    fetchedList.fetchedCount,
    fetchedList.updatedAt,
    fetchedList.endsList,
    savedListsRevision,
    pendingChanges,
    mailCache,
    provider,
    accountId,
    queryFolder,
    listSearch,
    page,
  ])
  const list = { ...fetchedList, value: visiblePage }
  // Load the next page ahead, so its own reserve is ready when it opens.
  const nextPageExists =
    !!fetchedPage &&
    (fetchedPage.total != null
      ? (page + 1) * pageSize < fetchedPage.total
      : (fetchedList.fetchedCount ?? 0) > pageSize)
  useEffect(() => {
    if (
      !nextPageExists ||
      peopleSearch ||
      disconnecting ||
      !queryFolder ||
      inboxWindow >= importantWindow
    )
      return
    void mailCache.client.prefetchQuery({
      queryKey: listKey(page + 1),
      queryFn: () => loadListPage(page + 1),
      staleTime: nativeMailRefreshInterval,
    })
    // listKey and loadListPage depend only on the values listed.
  }, [
    nextPageExists,
    disconnecting,
    mailCache,
    client,
    provider,
    accountId,
    queryFolder,
    listSearch,
    peopleSearch,
    page,
    inboxFolder?.id,
    inboxWindow,
  ])
  /** Accounts whose mail on screen is the last that was saved. */
  const unreachable = members
    .filter(({ id }) => fetchedPage?.failed?.includes(id))
    .map(({ name }) => name)
  const refreshingMail = useDelayedPending(
    list.fetching,
    JSON.stringify([provider, accountId, queryFolder, page, listSearch]),
  )
  const mailListPending =
    !searchSaved &&
    !list.value &&
    !list.error &&
    !folderResult.error &&
    (!folderResult.value || !!queryFolder)
  const message = useCachedRemote<NativeBody>(
    nativeMailKeys.message(provider, accountId, selected),
    () => client.message(accountId, selected),
    !!selected && !disconnecting,
  )
  // An email found on this device can be read from there when Gmail can't be reached.
  const savedText = useRemote<string | null>(
    message.error && !message.value && selected && savedReach !== 'none'
      ? JSON.stringify([accountId, selected, 'saved-text'])
      : '',
    () => services.saved!.text(accountId, selected),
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
  const draftResult = useRemote<{ id: string; draft: GmailDraft | null }>(
    draftSupport.value === true && compose
      ? JSON.stringify([draftAccount, 'edit', composeEpoch])
      : '',
    async () => {
      if (composeDraftId !== undefined)
        return { id: composeDraftId, draft: await gmailDrafts.load(draftAccount, composeDraftId) }
      // Answering an email again goes on with the answer it already has, and never with another.
      const answer =
        composeSeed?.draft.replySourceId &&
        savedReply(await gmailDrafts.list(draftAccount), composeSeed)
      return answer || { id: crypto.randomUUID(), draft: null }
    },
  )
  /** The drafts each account has on this device. */
  const draftScope = JSON.stringify([ownAddresses, 'summary'])
  const savedDrafts = useRemote<SavedDraft[]>(
    draftSupport.value === true && !compose && !account?.isReadOnly
      ? JSON.stringify([draftScope, draftRevision, refresh])
      : '',
    async () =>
      (
        await Promise.all(
          members.map(async ({ id }) =>
            (await gmailDrafts.list(id)).map((saved) => ({ ...saved, accountId: id })),
          ),
        )
      ).flat(),
    draftScope,
  )
  const scheduledMail = useScheduledMail({
    accountId,
    senders: members.map(({ id }) => id),
    enabled: provider === 'gmail' && draftSupport.value === true,
    sendBusy,
    disconnectingNow,
    notify: setNotice,
    fail: setProblem,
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
    !disconnecting && !compose && (!selected || split || settingsOpen),
    (count) => setNotice(`${count} ${count === 1 ? 'message' : 'messages'} moved to Trash.`),
    services.cleanup,
  )
  // Subscriptions and cleanup rules belong to one account, so their screens show one at a time.
  const [managedAccount, setManagedAccount] = useState('')
  const managed = members.find(({ id }) => id === managedAccount) ?? members[0]!
  const managedCleanup = cleanupIn(cleanup, combined ? managed.id : undefined)
  const accountPicker = combined ? (
    <Select
      aria-label="Account"
      className="h-8 max-w-64 text-xs"
      value={managed.id}
      onValueChange={setManagedAccount}
      options={members.map(({ id, name }) => ({ value: id, label: name }))}
    />
  ) : undefined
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
    ? person?.name || person?.email || 'Results'
    : gmailDraftFolder?.id === folderId
      ? 'Gmail drafts'
      : (activeFolder?.name ?? 'Mailbox')
  const canArchive = !showProjects && queryFolder === folderId && activeFolder?.role === 'inbox'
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
  const importantFirst = smartMode === 'important'
  // The important-first view sorts the whole first window, not one page of it.
  const windowed = (importantFirst || peopleSearch ? fetchedPage : list.value)?.emails
  const correspondents = useCorrespondents(
    client,
    accountId,
    folders.find((item) => item.role === 'sent')?.id,
    provider === 'gmail' && !disconnecting,
  )
  const known = useMemo(
    () => ({
      rules,
      addresses: new Set(correspondents?.addresses),
      threads: new Map(correspondents?.threads),
    }),
    [rules, correspondents],
  )
  const entries = useMemo(
    () =>
      peopleSearch
        ? (windowed ?? []).filter((item) => fromPerson(item, known, ownAddresses))
        : (windowed ?? []),
    [windowed, peopleSearch, known, ownAddresses],
  )
  const due = dueFollowUps(followUps, followUpNow)
  const dueInInbox = provider === 'gmail' && activeFolder?.role === 'inbox' && !search ? due : []
  const regularEntries = followUpMessageFilter(entries, dueInInbox)
  const inboxGroups = smartMode === 'classic' ? messageGroups(regularEntries) : []
  // Read mail keeps its place until the list is opened again or refreshed.
  const heldUnread = useHeldUnread(
    JSON.stringify([accountId, queryFolder, smartMode, panel, refresh]),
    canUseSmart ? entries : noMessages,
  )
  const smart = smartMode === 'unread' ? unreadGroups(regularEntries, rules, heldUnread) : []
  const allMailId = gmailScope.all ? gmailScope.id : undefined
  const tracking = useTracking({
    enabled: provider === 'gmail' && !disconnecting,
    store: projects,
    client,
    accountId,
    allMailId,
    inbox: canUseSmart && fetchedPage && page === 0 ? fetchedPage.emails : undefined,
    searching: importantFirst && !disconnecting,
  })
  const tracked = new Set(
    tracking.topics.flatMap(({ rows }) => rows.map(({ message }) => message.threadId)),
  )
  const senders = useSenders({
    accountId,
    members,
    enabled: cleanupEnabled && !disconnecting,
    idle: !compose && (!selected || split || settingsOpen),
    inbox: canUseSmart && fetchedPage && page === 0 ? fetchedPage.emails : undefined,
    onChanged: () => setRefresh((value) => value + 1),
  })
  const { data: contacts } = useQuery(
    {
      queryKey: ['saved-people'],
      queryFn: () => services.people!.list(),
      enabled: !!services.people,
      staleTime: compose ? 0 : nativeMailRefreshInterval,
    },
    mailCache.client,
  )
  const searchText = mailSearch.applied.text
  const resultWords = useMemo(() => searchWords(searchText), [searchText])
  const preloadResults = peopleSearch || (gmailSearching && !!person)
  const typing = mailSearch.applied.live
  useEffect(() => {
    if (!preloadResults || disconnecting || preloadCount === 0 || !entries.length) return
    const controller = new AbortController()
    // Results that change with every letter are only worth fetching once the typing stops.
    const pause = setTimeout(
      () =>
        void precacheNativeMessages({
          cache: mailCache,
          client,
          provider,
          accountId,
          gmail,
          messages: entries,
          signal: controller.signal,
          limit: Math.min(searchPreload, preloadCount),
        }),
      typing ? 700 : 0,
    )
    return () => {
      clearTimeout(pause)
      controller.abort()
    }
  }, [
    mailCache,
    client,
    gmail,
    provider,
    accountId,
    entries,
    preloadResults,
    typing,
    disconnecting,
    preloadCount,
  ])
  const people = useMemo(
    () =>
      recipientSuggestions({
        contacts,
        correspondents: correspondents?.people,
        senders: fetchedPage?.emails
          .filter(({ smartCategory }) => !smartCategory || smartCategory === 'people')
          .flatMap(({ from }) => from ?? []),
      }),
    [contacts, correspondents, fetchedPage],
  )
  const inboxNow = Math.max(followUpNow, list.updatedAt)
  const { answers, unread: unansweredMail } = useAnswers(
    accountId,
    entries,
    canUseSmart && !disconnecting,
    inboxNow,
  )
  const important = useImportantInbox({
    enabled: importantFirst,
    client,
    accountId,
    ownAddresses,
    sentFolderId: folders.find((item) => item.role === 'sent')?.id,
    messages: tracked.size
      ? regularEntries.filter((item) => !tracked.has(item.threadId))
      : regularEntries,
    rules,
    held: heldUnread,
    answers,
    now: inboxNow,
  })
  useEffect(() => {
    if (disconnecting || !inboxList.value || preloadCount === 0) return
    const controller = new AbortController()
    void precacheNativeMessages({
      cache: mailCache,
      client,
      provider,
      accountId,
      // What the list shows first is what gets opened first.
      messages: [
        ...(important.inbox?.important.map(({ message }) => message) ?? []),
        ...inboxList.value.emails,
      ],
      signal: controller.signal,
      limit: preloadCount,
      gmail,
    }).then(() =>
      // Then mail further down whose text would fill in its row. Only the text is needed.
      precacheNativeMessages({
        cache: mailCache,
        client,
        provider,
        accountId,
        messages: unansweredMail,
        signal: controller.signal,
        limit: answerPreload,
      }),
    )
    return () => controller.abort()
  }, [
    mailCache,
    client,
    gmail,
    provider,
    accountId,
    inboxList.value,
    inboxList.updatedAt,
    important.inbox,
    unansweredMail,
    disconnecting,
    preloadCount,
  ])
  const topicRows = importantFirst ? visibleTopicRows(tracking.topics, important.open) : []
  const selectableEntries = importantFirst
    ? [
        ...topicRows.filter(({ place }) => place === 'inbox').map(({ message }) => message),
        ...important.visible,
      ]
    : smartMode === 'classic'
      ? regularEntries
      : smart.flatMap(([, items]) => items)
  const selectionScope = JSON.stringify([
    provider,
    accountId,
    queryFolder,
    page,
    listSearch,
    smartMode,
    showProjects,
    showContacts,
    showNotes,
    showRaindrop,
    showJira,
    showZephyr,
    showDrafts,
    showOutbox,
    showFollowUps,
    catchUpOpen,
    compose,
    calendarOpen,
  ])
  // Projects can be renamed or removed on their own screen.
  const reloadTracking = tracking.reload
  useEffect(() => {
    if (!showProjects) reloadTracking()
  }, [showProjects, reloadTracking])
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
  const mailActions = useMailActions({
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
  const { markOpened } = mailActions
  const listedItem = entries.find((item) => item.id === selected)
  /** Where the open email was opened from, while the list beside it shows something else. */
  const openedFrom = useRef<{ item: NativeMessage; folderId: string; canArchive: boolean }>(null)
  if (listedItem) openedFrom.current = { item: listedItem, folderId: queryFolder, canArchive }
  const origin =
    !listedItem && openedFrom.current?.item.id === selected && selected
      ? openedFrom.current
      : undefined
  const selectedItem =
    listedItem ??
    (origin && { ...origin.item, keywords: message.value?.keywords ?? origin.item.keywords })
  const canArchiveOpened = origin ? origin.canArchive : canArchive
  const selectedElsewhere = tracking.topics
    .flatMap(({ rows }) => rows)
    .find(({ message, place }) => place === 'elsewhere' && message.id === selected)?.message
  /** The open message under Gmail's own conversation id, which its text alone doesn't have. */
  const opened: NativeMessage | undefined =
    selectedItem ??
    selectedElsewhere ??
    (message.value && {
      ...message.value,
      threadId: conversation.value?.messages[0]?.threadId ?? message.value.threadId,
    })
  // Tracked mail stays in its topic after archiving, but not after it is thrown away.
  const changeMessage: typeof mailActions.changeMessage = (action, row, originFolder) => {
    const target = row ?? opened
    const done =
      !row && origin && selectedItem
        ? mailActions.changeMessage(action, selectedItem, origin.folderId)
        : mailActions.changeMessage(action, row, originFolder)
    if (action === 'trash' && target) tracking.trashed([target])
    return done
  }
  const changeSelection: typeof mailActions.changeSelection = (action, items) => {
    const targets = items ?? checkedEntries
    const done = mailActions.changeSelection(action, items)
    if (action === 'trash') tracking.trashed(targets)
    return done
  }
  // Once for each time a message is opened, so marking it unread again while reading sticks.
  const markedOpen = useRef('')
  useEffect(() => {
    if (!selected) markedOpen.current = ''
    if (!selected || message.value?.id !== selected || markedOpen.current === threadKey) return
    markedOpen.current = threadKey
    markOpened(
      message.value,
      selectedElsewhere && allMailId ? { row: selectedElsewhere, folderId: allMailId } : undefined,
    )
  })
  useEffect(() => {
    if (held.current) return
    const unsent = takeUnsentNotice(accountId)
    if (unsent) setProblem(unsent)
  }, [accountId])
  const rowActions: MessageRowActions | undefined =
    provider === 'gmail' && account?.isReadOnly === false
      ? {
          busy: disconnecting,
          isBusy: (item) => mailCache.changes.isBusy(accountId, item),
          canArchive,
          canTrash: activeFolder?.role !== 'trash',
          run: (action, item) =>
            split && item.id === listedOpen && (action === 'archive' || action === 'trash')
              ? removeOpened(action)
              : void changeMessage(action, item),
        }
      : undefined
  const listRowActions: MessageRowActions | undefined = rowActions && {
    ...rowActions,
    contextMenu: (item) => {
      const open = () => chooseMessage(item.id)
      if (!checkedIds.has(item.id) || !checkedEntries.length)
        return [
          ...nativeMessageMenu(item, rowActions, open),
          ...trackMenu(item),
          ...senderMenu(item),
          ...clearMenu(item),
        ]
      const selectionMenu = nativeMessageMenu(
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
      return checkedEntries.length > 1
        ? [
            ...selectionMenu,
            { separator: true },
            {
              label: `Track ${checkedEntries.length} conversations…`,
              icon: <Eye size={14} />,
              shortcut: 'T',
              onSelect: () => startTracking(checkedEntries),
            },
          ]
        : [...selectionMenu, ...trackMenu(item)]
    },
  }
  const reminder = followUps.find((item) => item.id === activeFollowUp || item.emailId === selected)
  const sidebar = useSidebarDrawer(settingsOpen)
  /** The open email's row: itself, or the same conversation among search results. */
  const listedOpen =
    listedItem?.id ??
    (selected && opened ? entries.find((item) => item.threadId === opened.threadId)?.id : undefined)
  // The notch is cut from the card's corner, and there is only a card beside an open sidebar.
  const notched = useInboxStyle() === 'notched' && sidebar.pinned

  function changeRule(message: NativeMessage, changes: SenderRule, result: string) {
    changeSenderRule(smartSender(message), changes)
    setNotice(result)
  }
  /** Corrects how a sender's mail is sorted. The choice applies to all of their mail. */
  function senderMenu(message: NativeMessage): ContextMenuEntry[] {
    const address = smartSender(message)
    if (!canUseSmart || !address) return []
    const current = rules.get(address)
    const place = placeMessage(message, important.context)
    return [
      { separator: true },
      ...(current?.priority !== true
        ? [
            {
              label: 'Always important',
              icon: <BadgeCheck size={14} />,
              onSelect: () =>
                changeRule(
                  message,
                  { priority: true },
                  `Mail from ${address} will always come first.`,
                ),
            },
          ]
        : []),
      ...(current?.priority !== false
        ? [
            {
              label: 'Not important',
              icon: <ArrowDown size={14} />,
              onSelect: () =>
                changeRule(
                  message,
                  { priority: false },
                  `Mail from ${address} will no longer come first.`,
                ),
            },
          ]
        : []),
      ...('category' in place
        ? (
            [
              ['people', 'Other mail'],
              ['notifications', 'Updates'],
              ['newsletters', 'Newsletters'],
            ] as const
          )
            .filter(([category]) => category !== place.category)
            .map(([category, group]) => ({
              label: `Group under ${group}`,
              icon: <FolderInput size={14} />,
              onSelect: () =>
                changeRule(message, { category }, `Mail from ${address} moved to ${group}.`),
            }))
        : []),
      ...(current
        ? [
            {
              label: 'Sort this sender automatically',
              icon: <RefreshCw size={14} />,
              onSelect: () =>
                changeRule(
                  message,
                  { priority: undefined, category: undefined },
                  `Mail from ${address} is sorted automatically again.`,
                ),
            },
          ]
        : []),
    ]
  }
  function startTracking(messages: NativeMessage[]) {
    if (messages.length && tracking.ready) setTrackDialog({ accountId, messages })
    else if (messages.length) setProblem('Your tracked emails couldn’t be loaded. Try again.')
  }
  async function stopTracking(message: NativeMessage, name: string) {
    try {
      await tracking.remove(message)
      setNotice(`Removed from ${name}.`)
    } catch {
      setProblem(`Could not remove that email from ${name}. Try again.`)
    }
  }
  /** For mail that programs send. A person's mail isn't something to clear out. */
  function clearMenu(message: NativeMessage): ContextMenuEntry[] {
    const address = smartSender(message)
    if (!senders.available || !address || !message.smartCategory) return []
    if (message.smartCategory === 'people') return []
    const name = message.from?.[0]?.name || address
    return [
      { separator: true },
      {
        label: 'Clear out this sender…',
        icon: <Archive size={14} />,
        onSelect: () => setClearingSender({ address, name }),
      },
    ]
  }
  function trackMenu(message: NativeMessage): ContextMenuEntry[] {
    if (provider !== 'gmail' || !threadKeyOf(message.threadId)) return []
    const topic = tracking.find(message)
    return [
      { separator: true },
      topic
        ? {
            label: `Remove from ${topic.name}`,
            icon: <X size={14} />,
            onSelect: () => stopTracking(message, topic.name),
          }
        : {
            label: 'Track…',
            icon: <Eye size={14} />,
            shortcut: 'T',
            onSelect: () => startTracking([message]),
          },
    ]
  }
  function stopTopic(topic: Pick<TrackedTopic, 'id' | 'name'>) {
    tracking.stop(topic.id)
    setNotice(`Stopped tracking ${topic.name}. You can find it in Projects.`)
  }
  async function openTracked(topic: TrackedTopic, { message, place }: TrackedRow) {
    if (place !== 'linked') return chooseMessage(message.id)
    const from = accountId
    try {
      const id = await projects.open(from, topic.id, threadKeyOf(message.threadId) ?? '')
      if (readerIdentity.current.accountId === from && !readerIdentity.current.selected)
        chooseMessage(id)
    } catch {
      setProblem('Could not find that conversation. It may have been deleted.')
    }
  }
  const trackingView: TrackingView | undefined =
    importantFirst && (tracking.topics.length > 0 || tracking.problem)
      ? {
          topics: tracking.topics,
          problem: tracking.problem,
          retry: tracking.reload,
          selected,
          attention: (item) =>
            actionReason(
              item,
              rules.get(smartSender(item))?.category ?? item.smartCategory ?? 'people',
              followUpNow,
            ),
          openRow: (topic, row) => void openTracked(topic, row),
          rowMenu: (topic, row) => [
            {
              label: 'Open message',
              icon: <MailOpen size={14} />,
              onSelect: () => openTracked(topic, row),
            },
            { separator: true },
            {
              label: `Remove from ${topic.name}`,
              icon: <X size={14} />,
              onSelect: () => stopTracking(row.message, topic.name),
            },
          ],
          topicMenu: (topic) => {
            const unread = topic.rows
              .filter(({ message, place }) => place === 'inbox' && !message.keywords?.$seen)
              .map(({ message }) => message)
            return [
              ...(rowActions && unread.length
                ? [
                    {
                      label: 'Mark all as read',
                      icon: <MailOpen size={14} />,
                      onSelect: () => changeSelection('read', unread),
                    },
                  ]
                : []),
              {
                label: 'Edit topic…',
                icon: <SlidersHorizontal size={14} />,
                onSelect: () => setTrackDialog({ accountId, topicId: topic.id }),
              },
              {
                label: 'Stop tracking',
                icon: <X size={14} />,
                onSelect: () => stopTopic(topic),
              },
            ]
          },
        }
      : undefined
  const openedTopic = opened && provider === 'gmail' ? tracking.find(opened) : undefined
  const composer: ComposerSource | undefined =
    outgoing?.source ??
    (identities.value && draftReady
      ? {
          client,
          accountId,
          draftAccount,
          identities: identities.value,
          gmailMode: provider === 'gmail',
          seed: composeSeed,
          draftId: draftResult.value?.id ?? '',
          loadedDraft: provider === 'gmail' ? draftResult.value?.draft : undefined,
        }
      : undefined)
  /** The email a reply answers, when it is open. The reply is then written right under it. */
  const answered = (composer ? (composer.loadedDraft ?? composer.seed?.draft) : composeSeed?.draft)
    ?.replySourceId
  const replying =
    compose &&
    !!answered &&
    !!message.value &&
    !!selected &&
    [selected, ...thread.before.map(({ id }) => id), ...thread.after.map(({ id }) => id)].includes(
      answered,
    ) &&
    (!!composer || !(draftSupport.error || draftResult.error || identities.error))
  const wasReplying = useRef(false)
  useEffect(() => {
    // Keys go back to the email once its reply is closed or on its way.
    if (wasReplying.current && !compose && selected)
      document.querySelector<HTMLElement>('.native-reader')?.focus({ preventScroll: true })
    wasReplying.current = replying
  }, [replying, compose, selected])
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
    account: ownAddresses.join(', '),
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
  function openFromAlert(id: string) {
    notch?.withdraw([mailNotchId(id)])
    onNavigateMail?.()
    setSettingsSection(null)
    afterReply(() => {
      if (panel || folderId !== inboxFolder?.id) navigation.openFolder(inboxFolder?.id ?? '')
      if (id) showMessage(id)
    })
  }
  // The notch keeps an alert while this screen moves on, so it opens from wherever that is.
  const openLatest = useRef(openFromAlert)
  useLayoutEffect(() => {
    openLatest.current = openFromAlert
  })
  useMailAlerts({
    enabled: provider === 'gmail' && !disconnecting,
    on: alertsOn,
    accountId,
    members,
    rules,
    inbox: inboxPage?.emails,
    gmail,
    open: openFromAlert,
    mention: (alert, focused) => {
      if (notch) notch.announce(mailNotchAlert(alert, (id) => openLatest.current(id)))
      else if (focused && (panel || settingsOpen || calendarOpen)) showNotice(alert.title)
    },
    settled: (ids) => notch?.withdraw(ids.map(mailNotchId)),
  })
  useParcelAlerts({
    enabled: provider === 'gmail' && !disconnecting && alertsOn,
    accountId,
    inbox: inboxPage?.emails,
    now: inboxNow,
    gmail,
    open: (id) => openLatest.current(id),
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

  function focusRow(...ids: (string | undefined)[]) {
    requestAnimationFrame(() => {
      const rows = Array.from(
        messageList.current?.querySelectorAll<HTMLButtonElement>('[data-mail-row]') ?? [],
      )
      const row = ids
        .map((id) => rows.find((element) => element.dataset.mailRow === id))
        .find(Boolean)
      // The list was covered, so moving through messages may have left its row out of view.
      row?.focus({ preventScroll: true })
      row?.scrollIntoView({ block: 'nearest' })
    })
  }
  useEffect(() => {
    if (!split || !listedOpen) return
    messageList.current
      ?.querySelector(`[data-mail-row="${CSS.escape(listedOpen)}"]`)
      ?.closest('li')
      ?.scrollIntoView({ block: 'nearest' })
  }, [split, listedOpen])
  // Reading a message can move it to another group. Next and previous keep to the order the
  // list had when the first one was opened.
  const readingOrder = useRef<string[]>([])
  const listed = importantFirst
    ? [...topicRows.map(({ message }) => message.id), ...important.visible.map(({ id }) => id)]
    : selectableEntries.map((item) => item.id)
  const order =
    listedOpen && readingOrder.current.includes(listedOpen) ? readingOrder.current : listed
  const position = order.indexOf(listedOpen ?? selected)
  /** Beside the reader, mail in a folded group is passed over: its row couldn't be highlighted. */
  const hasRow = (id: string) =>
    !split || !!messageList.current?.querySelector(`[data-mail-row="${CSS.escape(id)}"]`)
  const neighbourId = (direction: 1 | -1, reachable = (id: string) => listed.includes(id)) => {
    // An email that isn't in the list, such as after a search, leads to the list's first.
    if (position < 0) return split ? listed[0] : undefined
    const side = direction === 1 ? order.slice(position + 1) : order.slice(0, position).reverse()
    return side.find(reachable)
  }
  const neighbour = (direction: 1 | -1) => {
    const id = neighbourId(direction)
    if (id === undefined) return undefined
    return () => {
      const shown = neighbourId(direction, (other) => listed.includes(other) && hasRow(other))
      if (shown !== undefined) chooseMessage(shown)
    }
  }
  const messageStep = { previous: neighbour(-1), next: neighbour(1) }
  /** Runs something that takes the open email away, once any reply under it is saved and closed. */
  function afterReply(run: () => void) {
    const leave = compose ? leaveComposer.current : null
    if (!leave) return run()
    void leave().then((closed) => {
      if (closed) run()
    })
  }
  // An open message is saved as a draft and closed, the same as when leaving it.
  useBeforeRestart(async () => {
    const leave = compose ? leaveComposer.current : null
    return !leave || (await leave()) || 'Your message is still open. Send or close it first.'
  })
  /** Closes the message and puts the user back on its row. */
  function returnToList() {
    afterReply(showList)
  }
  function showList() {
    const ids = [listedOpen ?? selected, neighbourId(1), neighbourId(-1)]
    chooseMessage('')
    focusRow(...ids)
  }
  /** Archives or trashes the open message, then moves to the row that takes its place. */
  function removeOpened(action: 'archive' | 'trash') {
    afterReply(() => remove(action))
  }
  function remove(action: 'archive' | 'trash') {
    if (opened && mailCache.changes.isBusy(accountId, opened)) return
    const ids = position < 0 ? [] : [neighbourId(1), neighbourId(-1)]
    const next = ids.find((id) => id !== undefined && hasRow(id))
    void changeMessage(action)
    // Beside the list the next email opens in its place, so clearing an inbox is one key each.
    if (split && next) showMessage(next)
    else if (!showProjects) focusRow(...ids)
  }
  async function respondTo(mode: ResponseMode, focusedId?: string) {
    if (!focusedId) return respond(mode)
    if (!canCompose || provider !== 'gmail') return
    const identity = readerIdentity.current
    try {
      const source = await mailCache.client.fetchQuery({
        queryKey: nativeMailKeys.message(provider, accountId, focusedId),
        queryFn: () => client.message(accountId, focusedId),
      })
      if (readerIdentity.current === identity) await respond(mode, source)
    } catch {
      if (readerIdentity.current === identity)
        setProblem('Could not load that message to reply to. Try again.')
    }
  }
  useMailShortcuts({
    calendarOpen,
    settingsOpen,
    canSearch:
      !!folderId &&
      (!panel || showFollowUps || showOutbox || catchUpOpen) &&
      (!compose || split) &&
      !disconnecting,
    canCompose,
    canNavigateList: !compose && !panel && !settingsOpen,
    list: messageList,
    openSettings,
    closeSettings,
    search: focusSearch,
    compose: startCompose,
    closeReader: selected ? returnToList : search && !panel ? clearSearch : undefined,
    step: selected
      ? (direction) => (direction === 1 ? messageStep.next : messageStep.previous)?.()
      : undefined,
    trash:
      rowActions?.canTrash && !disconnecting
        ? (focusedId) => {
            if (checkedEntries.length) void changeSelection('trash')
            else {
              if (selected && (!focusedId || focusedId === listedOpen)) removeOpened('trash')
              else
                void changeMessage(
                  'trash',
                  entries.find((entry) => entry.id === focusedId),
                )
            }
          }
        : undefined,
    organize:
      rowActions && !disconnecting
        ? (action, focusedId) => {
            if (checkedEntries.length)
              void changeSelection(action === 'archive' ? action : bulkActions[action])
            else if (focusedId && focusedId !== listedOpen)
              void changeMessage(
                action,
                entries.find((entry) => entry.id === focusedId),
              )
            else if (selected && action === 'archive') removeOpened(action)
            else if (selected) void changeMessage(action)
          }
        : undefined,
    reply:
      provider === 'gmail' && canCompose
        ? (mode, focusedId) => void respondTo(mode, focusedId)
        : undefined,
    track:
      provider === 'gmail' && !disconnecting
        ? (focusedId) => {
            const focused = focusedId ? entries.find((entry) => entry.id === focusedId) : opened
            if (checkedEntries.length) startTracking(checkedEntries)
            else if (focused) editTracking(focused)
          }
        : undefined,
    catchUp:
      important.inbox?.newsletters.length && !selected && !disconnecting
        ? () => openPanel('catch-up')
        : undefined,
    codex: !compose && !disconnecting ? codexControls?.open : undefined,
    undo: !compose && !disconnecting ? () => mailCache.activity.undoLatest(accountId) : undefined,
  })

  /** Goes back to the inbox, onto the line the newsletters opened from while it is there. */
  function closeCatchUp() {
    navigation.closePanel()
    requestAnimationFrame(() => {
      const entry = messageList.current?.querySelector<HTMLElement>('[data-mail-bundle="catch-up"]')
      ;(entry ?? messageList.current)?.focus({ preventScroll: true })
    })
  }
  /** Opens the topic an email is in, or offers to put it in one. */
  function editTracking(message: NativeMessage) {
    const topic = tracking.find(message)
    if (topic) setTrackDialog({ accountId, topicId: topic.id })
    else if (threadKeyOf(message.threadId)) startTracking([message])
  }
  function closeTrackDialog() {
    const ids = trackDialog && 'messages' in trackDialog ? trackDialog.messages : []
    setTrackDialog(undefined)
    if (selected) requestAnimationFrame(() => optionsTrigger.current?.focus())
    else if (ids.length) focusRow(...ids.map(({ id }) => id))
  }
  function chooseMessage(id: string) {
    afterReply(() => showMessage(id))
  }
  function showMessage(id: string) {
    setMessageDialog(undefined)
    if (id) clearSelection()
    // The list stays on screen beside the reader, so it has no place to come back to.
    if (!split) mailSearch.rememberMessage(id, selected)
    if (id && !readingOrder.current.includes(id)) readingOrder.current = listed
    if (!id) readingOrder.current = []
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
      setProblem(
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

  /** Goes to the search bar, coming back to mail first from a screen that doesn't have one. */
  function focusSearch() {
    if (mailSearch.focus()) return
    onNavigateMail?.()
    setSettingsSection(null)
    navigation.closePanel()
    requestAnimationFrame(() => mailSearch.focus())
  }
  function switchFolder(id: string) {
    onNavigateMail?.()
    setSettingsSection(null)
    clearSearch()
    navigation.openFolder(id)
  }
  function switchAccount(id: string) {
    onNavigateMail?.()
    setActiveProject('')
    setSettingsSection(null)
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
    if (panel === 'projects') clearSearch()
    setContactShown('')
    navigation.openPanel(panel)
    if (panel === 'drafts') setDraftRevision((value) => value + 1)
  }
  const inNotes = useRef(false)
  useLayoutEffect(() => {
    inNotes.current = showNotes && !calendarOpen && !settingsOpen
  })
  const linkable = (message: NativeMessage): FoundEmail[] => {
    const thread = splitId(message.threadId)
    const id = provider === 'gmail' ? threadKeyOf(thread.id) : message.id
    if (!id) return []
    const from = message.from?.[0]
    return [
      {
        item: { kind: 'email', provider, account: thread.accountId ?? accountId, id },
        subject: message.subject?.trim() || '(No subject)',
        from: from?.name || from?.email || '',
        date: message.receivedAt ?? null,
      },
    ]
  }
  /** What notes link to, and how those links open. */
  const notesOutside: NotesOutside = {
    show: openPanel,
    showContact: (id) => {
      openPanel('contacts')
      setContactShown(id)
    },
    savedEmails: (text) => {
      const words = text.toLowerCase().split(/\s+/).filter(Boolean)
      const found = new Map<string, NativeMessage>()
      for (const { queryKey, state } of mailCache.client
        .getQueryCache()
        .findAll({ queryKey: nativeMailScope(provider, accountId) })) {
        if (queryKey[3] !== 'list') continue
        for (const message of (state.data as NativeList | undefined)?.emails ?? []) {
          const about = [message.subject, message.from?.[0]?.name, message.from?.[0]?.email]
            .join(' ')
            .toLowerCase()
          if (words.every((word) => about.includes(word))) found.set(message.threadId, message)
        }
      }
      return [...found.values()]
        .sort((a, b) => (b.receivedAt ?? '').localeCompare(a.receivedAt ?? ''))
        .slice(0, 12)
        .flatMap(linkable)
    },
    findEmails: async (text) => {
      const place = provider === 'gmail' ? gmailScope.id : (inboxFolder?.id ?? folderId)
      if (!place) return []
      return (await client.query(accountId, place, 0, 12, text)).emails.flatMap(linkable)
    },
    showEmail: async (item) => {
      const owner = session.accounts.find(({ id }) => id === item.account)
      if (!owner) throw new Error('This email’s account isn’t connected on this computer.')
      const mailbox = mailboxes.accounts.some(({ id }) => id === owner.id)
        ? owner.id
        : combinedAccountId
      const id =
        item.provider === 'gmail'
          ? await gmail.findConversation(owner.id, item.id)
          : (await jmapMessage(owner.id, item.id)).id
      // Whoever went somewhere else meanwhile stays there.
      if (!inNotes.current) return
      if (mailbox !== accountId) switchAccount(mailbox)
      else clearSearch()
      navigation.closePanel()
      chooseMessage(id)
    },
  }
  const jmapMessage = (owner: string, id: string) =>
    (clientForProvider?.('jmap') ?? defaultClient).message(owner, id)
  function startCompose(seed?: ComposeSeed) {
    if (!canCompose) return
    onNavigateMail?.()
    navigation.closePanel()
    setSettingsSection(null)
    openComposer({ seed })
  }
  /** The account to write from: where the answered email is, or the one last written from. */
  function startingAccount(seed?: ComposeSeed) {
    const source = seed?.mode !== 'new' && seed?.source && memberFor(seed.source.id)
    if (source) return source.id
    return (members.find(({ id }) => id === lastFrom) ?? members[0]!).id
  }
  function openComposer(request: ComposeRequest) {
    const { seed, saved } = request
    setNotice('')
    if (held.current) {
      // One composer is open at a time, so the last message goes now and this one opens after it.
      composeNext.current = { ...request, accountId }
      held.current.message.sendNow()
      return
    }
    setOutgoing(undefined)
    setComposeSeed(seed)
    setComposeAccount(saved?.accountId ?? startingAccount(seed))
    setComposeDraftId(saved?.id)
    setComposeEpoch((epoch) => epoch + 1)
    setCompose(true)
  }
  /** What happens to a message between pressing Send and Gmail accepting it. */
  const sending = (source: ComposerSource) => ({
    onHold: (message: HeldMessage) => {
      const activityId = mailCache.activity.start({
        accountId: source.accountId,
        subject: message.subject || '(No subject)',
        text: 'Sending message…',
      })
      mailCache.activity.offerUndo(activityId, () => void message.undo())
      held.current = { message, activityId }
      noteHeldMessage(source.accountId, message)
      setOutgoing({ source, leaving: true })
      setCompose(false)
    },
    onDelivering: () => {
      forgetHeldMessage(source.accountId)
      if (held.current) mailCache.activity.withdrawUndo(held.current.activityId)
    },
    onReturn: () => {
      forgetHeldMessage(source.accountId)
      if (held.current) mailCache.activity.discard(held.current.activityId)
      held.current = null
      composeNext.current = null
      onNavigateMail?.()
      setSettingsSection(null)
      navigation.closePanel()
      if (readerIdentity.current.accountId !== source.accountId) switchAccount(source.accountId)
      setOutgoing({ source, leaving: false })
      setCompose(true)
    },
    onSent: (detail: string) => {
      if (held.current)
        mailCache.activity.finish(held.current.activityId, {
          state: 'success',
          text: 'Message sent.',
          detail,
        })
      held.current = null
      // The conversation gains the reply that was just sent.
      const answered = (source.loadedDraft ?? source.seed?.draft)?.replySourceId
      if (answered)
        void mailCache.client.invalidateQueries({
          queryKey: nativeMailScope('gmail', source.accountId),
          predicate: ({ queryKey }) => queryKey.includes('conversation'),
        })
      setOutgoing(undefined)
      setDraftRevision((value) => value + 1)
      setRefresh((value) => value + 1)
      const next = composeNext.current
      composeNext.current = null
      if (next && readerIdentity.current.accountId === next.accountId) openComposer(next)
    },
  })
  const responseRequest = useRef(0)
  async function respond(mode: ResponseMode, source = message.value) {
    if (!canCompose || !source || provider !== 'gmail') return
    setNotice('')
    const request = ++responseRequest.current
    const identity = readerIdentity.current
    const isCurrent = () =>
      request === responseRequest.current &&
      readerIdentity.current === identity &&
      readerIdentity.current.canCompose &&
      !disconnectingNow.current
    let ownAddresses: string[] = []
    if (mode === 'replyAll') {
      try {
        const senders = await mailCache.client.fetchQuery({
          queryKey: nativeMailKeys.identities(provider, accountId),
          queryFn: () => client.identities(accountId),
        })
        ownAddresses = senders.map((sender) => sender.email)
      } catch {
        if (isCurrent()) setProblem('Could not load your sending addresses. Try Reply all again.')
        return
      }
    }
    if (!isCurrent()) return
    openComposer({
      seed: responseDraft(mode, source, messageText(source), when(source.receivedAt), ownAddresses),
    })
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
              const seed = responseDraft(
                'reply',
                source,
                messageText(source),
                when(source.receivedAt),
              )
              if (!seed.draft.recipient) throw new Error('This message has no valid reply address.')
              if (draftSupport.value) {
                const saved = await gmailDrafts.list(memberFor(source.id)?.id ?? accountId)
                if (savedReply(saved, seed))
                  throw new Error(
                    'You already have a saved reply to this email. Finish or discard it before using this one.',
                  )
              }
              assertCurrent()
              seed.draft.body = body.trim() + seed.draft.body
              openComposer({ seed })
            }
          : undefined,
    })
  }

  async function disconnect(target: string) {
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
      await client.disconnect(target)
      // The combined lists hold this account's mail too, and load again for the others.
      await mailCache.remove(provider, combined ? [target, accountId] : [target])
      for (const name of [senderRulesPreference, trackingPreference, catchUpPreference])
        forgetSavedPreference(target, name)
      const remaining = removeMailAccount(session, target)
      if (updateSession) updateSession(remaining)
      else leave()
      if (remaining) {
        navigation.switchAccount(mailboxSession(remaining).primaryAccountId)
        setDisconnecting(false)
        disconnectingNow.current = false
      }
    } catch (cause) {
      setProblem(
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
      else
        (sidebar.pinned ? settingsTrigger : sidebar.trigger).current?.focus({ preventScroll: true })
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
                label: 'Reply all',
                icon: <ReplyAll size={14} />,
                disabled: !canCompose,
                onSelect: () => respond('replyAll'),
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
        ...(opened ? trackMenu(opened) : []),
        ...(selectedItem ? senderMenu(selectedItem) : []),
        ...(selectedItem ? clearMenu(selectedItem) : []),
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
                label: `Ask ${codexControls?.name ?? 'Codex'} about this email`,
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
          ...(canArchiveOpened && selectedItem
            ? [
                {
                  id: 'archive',
                  label: 'Archive (E)',
                  icon: <Archive size={16} aria-hidden />,
                  disabled: readerActionDisabled,
                  onSelect: () => removeOpened('archive'),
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
                  onSelect: () => removeOpened('trash'),
                },
              ]
            : []),
          {
            id: 'read',
            label: message.value.keywords?.$seen ? 'Mark as unread (U)' : 'Mark as read (U)',
            icon: message.value.keywords?.$seen ? (
              <Mail size={16} aria-hidden />
            ) : (
              <MailOpen size={16} aria-hidden />
            ),
            disabled: readerActionDisabled,
            onSelect: () => void changeMessage('read'),
          },
          ...(opened && threadKeyOf(opened.threadId)
            ? [
                {
                  id: 'track',
                  label: openedTopic ? `Tracked in ${openedTopic.name} (T)` : 'Track (T)',
                  icon: <Eye size={16} aria-hidden />,
                  disabled: disconnecting,
                  onSelect: () => editTracking(opened),
                },
              ]
            : []),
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
  /** Searching one folder, or by sender, date or attachment, is about mail alone. */
  const searchesAll =
    provider === 'gmail' ? gmailScope.all : !!inboxFolder && folderId === inboxFolder.id
  const { filters: mailFilters } = mailSearch.applied
  const elsewhere =
    search &&
    searchesAll &&
    !person &&
    !fromFilter.trim() &&
    !mailFilters.age &&
    !mailFilters.attachment
      ? wordsElsewhere(searchText)
      : ''
  const searchBar = (
    <MailSearchForm
      search={mailSearch}
      provider={provider}
      placeholder={searchesAll ? 'Search mail, notes and more' : 'Search this folder'}
      disabled={!folderId}
      wide={split}
      people={people}
      answers={savedReach === 'none' ? undefined : (query) => !!savedQuery(query)}
    />
  )
  /** Choosing something in the sidebar puts it away again. */
  const thenClose =
    <Args extends unknown[]>(run: (...args: Args) => void) =>
    (...args: Args) => {
      sidebar.close()
      run(...args)
    }
  const mailboxOpen =
    !calendarOpen &&
    !showProjects &&
    !showContacts &&
    !showNotes &&
    !showRaindrop &&
    !showJira &&
    !showZephyr &&
    !(showDrafts && !compose) &&
    !catchUpOpen
  const refreshButton = (
    <IconButton
      label={refreshingMail ? 'Refreshing messages…' : 'Refresh'}
      className="top-bar-button"
      disabled={disconnecting}
      onClick={() => setRefresh((value) => value + 1)}
    >
      <RefreshCw
        size={16}
        className={refreshingMail ? 'motion-safe:animate-spin' : undefined}
        aria-hidden
      />
    </IconButton>
  )
  const composeButton = (
    <IconButton
      label="Compose"
      className="top-bar-button"
      disabled={!canCompose}
      onClick={() => startCompose()}
    >
      <SquarePen size={17} aria-hidden />
    </IconButton>
  )
  const listBar = (
    <div className="mail-list-bar">
      {!sidebar.pinned && (
        <SidebarButton trigger={sidebar.trigger} open={sidebar.open} onClick={sidebar.toggle} />
      )}
      {searchBar}
      {refreshButton}
      {!sidebar.pinned && composeButton}
    </div>
  )
  const everythingTotal = peopleSearch ? undefined : list.value?.total
  const deeper = !!fetchedPage && (fetchedPage.total ?? 0) > fetchedPage.emails.length
  const chooseScope = (scope: SearchScope) => {
    setPage(0)
    setSearchScope(scope)
    if (messageList.current) messageList.current.scrollTop = 0
  }
  const seeEverything = (
    <button
      type="button"
      className="rounded text-foreground underline underline-offset-2 hover:text-strong focus-visible:outline-2"
      onClick={() => chooseScope('everything')}
    >
      Search everything
    </button>
  )
  const savedLine = searchSaved && (
    <SavedReach whole={savedReach === 'whole'} askGmail={() => setAskGmail(true)} />
  )
  const results = gmailSearching
    ? {
        start: savedReach !== 'none' && scoped && !searchText.includes(':') && (
          <PeopleLine
            people={matchingPeople(people, searchText, 3)}
            choose={({ name, email }) =>
              mailSearch.submit('', {
                ...mailSearch.applied.filters,
                person: { name: name ?? '', email },
              })
            }
          />
        ),
        views: scoped
          ? [
              {
                id: 'people',
                name: 'People',
                count: 0,
                total: peopleSearch && fetchedPage ? entries.length.toLocaleString() : undefined,
                choose: () => chooseScope('people'),
              },
              {
                id: 'everything',
                name: 'Everything',
                count: 0,
                total: everythingTotal?.toLocaleString(),
                choose: () => chooseScope('everything'),
              },
            ]
          : [],
        active: peopleSearch ? 'people' : 'everything',
        groups: searchGroups(entries),
        words: resultWords,
        end: peopleSearch ? (
          <p className="px-4 py-4 text-xs text-muted">
            {deeper && (
              <>
                <button
                  type="button"
                  className="rounded text-foreground underline underline-offset-2 hover:text-strong focus-visible:outline-2 disabled:opacity-40"
                  disabled={list.fetching}
                  onClick={() => setSearchDepth((depth) => depth + importantWindow)}
                >
                  {list.fetching ? 'Looking further back…' : 'Look further back'}
                </button>{' '}
                or{' '}
              </>
            )}
            {deeper ? <span className="lowercase">{seeEverything}</span> : seeEverything}
            {', with newsletters and automated mail.'}
            {savedLine && <span className="mt-1.5 block">{savedLine}</span>}
          </p>
        ) : savedLine && !nextPageExists ? (
          <p className="px-4 py-4 text-xs text-muted">{savedLine}</p>
        ) : undefined,
        empty: peopleSearch ? (
          <>
            <p>No emails from people match.</p>
            <p className="mt-2 text-xs">{seeEverything}, with newsletters and automated mail.</p>
            {savedLine && <p className="mt-1.5 text-xs">{savedLine}</p>}
          </>
        ) : savedLine ? (
          <>
            <p>No matching messages.</p>
            <p className="mt-2 text-xs">{savedLine}</p>
          </>
        ) : undefined,
      }
    : undefined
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
        onSelect: focusSearch,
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
      {settingsSection && (
        <SettingsScreen
          section={settingsSection}
          navigate={setSettingsSection}
          close={closeSettings}
          session={session}
          openAccounts={members.map(({ id }) => id)}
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
          cancelAccountSetup={() => setAddingAccount(false)}
          disconnect={(id) => void disconnect(id)}
          disconnectDisabled={
            sendBusy || disconnecting || compose || scheduleBusy || mailActionBusy || cleanup.busy
          }
          disconnecting={disconnecting}
          cleanup={
            cleanupEnabled ? (
              <SenderCleanupPanel
                key={managed.id}
                cleanup={managedCleanup}
                accountName={managed.name || 'this account'}
                accountPicker={accountPicker}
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
        className={`relative grid min-h-0 flex-1 ${sidebar.pinned ? 'grid-cols-[clamp(230px,19vw,270px)_minmax(0,1fr)] gap-1 py-1.5 pr-1.5' : 'grid-cols-[minmax(0,1fr)] bg-background'}`}
      >
        {sidebar.open && (
          <div
            aria-hidden
            className="fixed inset-x-0 top-(--window-top) bottom-0 z-40 bg-black/40"
            onClick={sidebar.dismiss}
          />
        )}
        <div
          ref={sidebar.drawer}
          id="workspace-sidebar"
          hidden={!sidebar.pinned && !sidebar.open}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !sidebar.open || event.defaultPrevented) return
            event.preventDefault()
            event.stopPropagation()
            sidebar.dismiss()
          }}
          className={
            sidebar.pinned
              ? 'grid min-h-0 min-w-0'
              : sidebar.open
                ? 'fixed top-(--window-top) bottom-0 left-0 z-40 grid w-[270px] max-w-[85vw] border-r border-border-strong bg-sidebar py-1.5 shadow-popup'
                : 'hidden'
          }
        >
          <MailSidebar
            session={mailboxes}
            members={members}
            provider={provider}
            pinned={sidebar.pinned}
            togglePinned={sidebar.togglePinned}
            close={sidebar.close}
            view={{ accountId, folderId, panel, calendarOpen }}
            folderResult={folderResult}
            actions={{
              mail: thenClose(returnToMail),
              compose: thenClose(() => startCompose()),
              folder: thenClose(switchFolder),
              panel: thenClose(openPanel),
              account: thenClose(switchAccount),
              calendar: thenClose(() => {
                clearEmailScope?.()
                openCalendar()
              }),
              settings: thenClose((section?: 'integrations') => openSettings(section)),
              addAccount: updateSession
                ? thenClose(() => {
                    openSettings('accounts')
                    setAddingAccount(true)
                  })
                : undefined,
              refresh: () => setRefresh((value) => value + 1),
              disconnect: thenClose((id: string) => void disconnect(id)),
            }}
            canCompose={canCompose}
            disabled={compose || disconnecting}
            disconnectDisabled={compose || sendBusy || mailActionBusy || disconnecting}
            refreshDisabled={disconnecting}
            draftCount={savedDrafts.value?.length ?? 0}
            settingsTrigger={settingsTrigger}
          />
        </div>
        <div className="flex min-h-0 min-w-0 flex-col" inert={sidebar.open}>
          {(!sidebar.pinned || mailboxOpen) && !split && (
            <WorkspaceTopBar
              trigger={sidebar.trigger}
              open={sidebar.open}
              openSidebar={sidebar.pinned ? undefined : sidebar.toggle}
            >
              {mailboxOpen && (
                <>
                  {searchBar}
                  {refreshButton}
                </>
              )}
              {!sidebar.pinned && !calendarOpen && composeButton}
            </WorkspaceTopBar>
          )}
          {calendarContent && (
            <div
              hidden={!calendarOpen}
              inert={!calendarOpen}
              style={!calendarOpen ? { display: 'none' } : undefined}
              className="min-h-0 min-w-0 flex-1"
            >
              {calendarContent()}
            </div>
          )}
          <div
            ref={mailArea}
            hidden={calendarOpen}
            inert={calendarOpen}
            style={calendarOpen ? { display: 'none' } : undefined}
            className={`mail-card grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)] overflow-hidden bg-background ${sidebar.pinned ? 'rounded-lg border border-border-strong' : ''} ${notched ? 'inbox-notched' : ''} ${split ? 'mail-beside grid-cols-[clamp(340px,38%,440px)_minmax(0,1fr)] [&>*]:col-start-2 [&>*]:row-start-1 [&>.calm-mail]:col-start-1' : readerOpen && showProjects ? 'grid-cols-[minmax(245px,0.88fr)_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)] [&>*]:col-start-1 [&>*]:row-start-1'}`}
          >
            {showDrafts && !compose ? (
              <GmailDraftsPanel
                support={draftSupport.value}
                failed={!!(draftSupport.error || savedDrafts.error)}
                drafts={savedDrafts.value}
                canCompose={canCompose}
                server={
                  gmailDraftFolder ? { open: () => switchFolder(gmailDraftFolder.id) } : undefined
                }
                reopen={(saved) => {
                  if (!canCompose) return
                  // Reopening the draft on its way out calls it back.
                  const leaving = held.current?.message
                  if (
                    !saved ||
                    leaving?.from !== saved.accountId ||
                    leaving.draftId !== saved.id ||
                    !leaving.undo()
                  )
                    openComposer({ saved })
                }}
                retry={() => {
                  if (draftSupport.error) setDraftSupportRevision((value) => value + 1)
                  setDraftRevision((value) => value + 1)
                }}
                close={() => navigation.closePanel()}
              />
            ) : showNotes ? (
              <NotesWorkspace
                active={!settingsOpen && !calendarOpen && !sidebar.open}
                outside={notesOutside}
              />
            ) : showRaindrop ? (
              <RaindropWorkspace active={!settingsOpen && !calendarOpen && !sidebar.open} />
            ) : showJira ? (
              <JiraWorkspace active={!settingsOpen && !calendarOpen && !sidebar.open} />
            ) : showZephyr ? (
              <ZephyrWorkspace
                active={!settingsOpen && !calendarOpen && !sidebar.open}
                openJira={() => openPanel('jira')}
              />
            ) : showContacts ? (
              <ContactsDirectory
                show={contactShown}
                gmailAccountId={provider === 'gmail' ? managed.id : undefined}
                accountName={managed.name || 'this account'}
                accountPicker={accountPicker}
                cleanup={cleanupEnabled ? managedCleanup : undefined}
                senders={
                  senders.available
                    ? (views) => (
                        <SendersView
                          senders={senders}
                          views={views}
                          close={() => navigation.closePanel()}
                        />
                      )
                    : undefined
                }
                close={() => navigation.closePanel()}
                compose={
                  canCompose
                    ? (recipient) => {
                        navigation.closePanel()
                        openComposer({
                          seed: { mode: 'new', draft: { ...blankGmailDraft(), recipient } },
                        })
                      }
                    : undefined
                }
              />
            ) : (
              <>
                {showProjects && (
                  <ProjectsPanel
                    key={accountId}
                    revision={projectRevision}
                    accountId={accountId}
                    activeId={activeProject}
                    onSelect={(id) => {
                      if (id !== activeProject) closeMessage()
                      setActiveProject(id)
                    }}
                    onOpen={chooseMessage}
                    commands={projects}
                  />
                )}
                <MailboxPane
                  provider={provider}
                  accountId={accountId}
                  // The sidebar beside it already names the account.
                  accountName={combined || (split && sidebar.pinned) ? undefined : account?.name}
                  title={title}
                  folderId={folderId}
                  activeFolder={activeFolder}
                  showProjects={showProjects}
                  covered={catchUpOpen || (readerOpen && !split)}
                  bar={split ? listBar : undefined}
                  results={results}
                  elsewhere={
                    elsewhere.length > 1 && (
                      <ElsewhereResults
                        query={elsewhere}
                        mark={(text) => <Marked text={text} words={resultWords} />}
                        disabled={compose || disconnecting}
                        show={openPanel}
                        showContact={notesOutside.showContact}
                      />
                    )
                  }
                  own={(id) => memberFor(id)?.name}
                  list={list}
                  loading={mailListPending}
                  refreshingMail={refreshingMail}
                  search={search}
                  inbox={{
                    enabled: canUseSmart,
                    selectedMode: inboxMode,
                    chooseMode: (mode) => {
                      navigation.closePanel()
                      if (!split) closeMessage()
                      setPage(0)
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
                    important: important.inbox && {
                      inbox: important.inbox,
                      open: important.open,
                      toggle: important.toggle,
                      tracking: trackingView,
                      archive:
                        rowActions && canArchive && !disconnecting
                          ? (messages) => void changeSelection('archive', messages)
                          : undefined,
                      catchUp: () => openPanel('catch-up'),
                      beyond: Math.max(0, (fetchedPage?.total ?? 0) - entries.length),
                    },
                  }}
                  answers={answers}
                  selection={selection}
                  actions={listRowActions}
                  selected={listedOpen ?? selected}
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
                {catchUpOpen && important.inbox && (
                  <CatchUp
                    key={accountId}
                    accountId={accountId}
                    client={client}
                    allMailId={allMailId}
                    newsletters={important.inbox.newsletters}
                    mail={entries}
                    active={!settingsOpen && !calendarOpen && !sidebar.open && !disconnecting}
                    close={closeCatchUp}
                    keep={
                      rowActions && !disconnecting
                        ? (item) => void changeMessage('star', item)
                        : undefined
                    }
                    archive={
                      rowActions && canArchive && !disconnecting
                        ? (messages) => void changeSelection('archive', messages)
                        : undefined
                    }
                    opened={markOpened}
                    undo={() => mailCache.activity.undoLatest(accountId)}
                  />
                )}
                {compose && !replying ? (
                  composer ? null : (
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
                    savedText={savedText.value}
                    conversation={conversation}
                    conversationEnabled={conversationEnabled}
                    thread={thread}
                    earlier={timeline.before}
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
                    closeMessage={showProjects ? closeMessage : returnToList}
                    back={showProjects || split ? undefined : title}
                    full={!showProjects}
                    step={showProjects || (position < 0 && !split) ? undefined : messageStep}
                    replyingTo={replying ? answered : undefined}
                    replySlot={setReplySlot}
                    viewDay={
                      compose ? undefined : (date) => openCalendar({ date, sequence: Date.now() })
                    }
                  >
                    {message.value && (
                      <>
                        <AccountLine of={selected} to={message.value.to} />
                        {openedTopic && (
                          <TrackedLine
                            name={openedTopic.name}
                            remove={() => {
                              if (opened) void stopTracking(opened, openedTopic.name)
                            }}
                          />
                        )}
                        {importantFirst && selectedItem && !openedTopic && (
                          <SortingLine
                            place={placeMessage(selectedItem, important.context)}
                            setImportant={(priority) =>
                              changeRule(
                                selectedItem,
                                { priority },
                                priority
                                  ? 'Mail from this sender will always come first.'
                                  : 'Mail from this sender will no longer come first.',
                              )
                            }
                          />
                        )}
                        {reminder && (
                          <p className="mt-1 text-xs text-muted">
                            {reminder.mode === 'waiting_reply' ? 'Waiting for reply' : 'Follow up'}{' '}
                            · {new Date(reminder.dueAt).toLocaleDateString()}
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
                                  activeFolder?.role === 'sent' ||
                                  reminder?.mode === 'waiting_reply'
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
                ) : split ? (
                  <ReaderPlaceholder />
                ) : null}
              </>
            )}
            {composer && (compose || outgoing?.leaving) && (
              <Composer
                key={composeEpoch}
                {...composer}
                {...sending(composer)}
                hidden={!compose}
                inline={replying}
                slot={replySlot}
                back={selected ? 'Email' : split ? 'Close' : title}
                people={people}
                leave={leaveComposer}
                scheduleMessage={
                  composer.accountId === accountId &&
                  provider === 'gmail' &&
                  draftSupport.value === true
                    ? addScheduled
                    : undefined
                }
                close={() => {
                  setCompose(false)
                  setOutgoing(undefined)
                  setDraftRevision((value) => value + 1)
                }}
                busyChange={setSendBusy}
                fromChanged={setLastFrom}
              />
            )}
          </div>
        </div>
      </div>
      <MailProblem
        activity={mailCache.activity}
        accountId={accountId}
        problem={problem}
        dismissProblem={() => setProblem('')}
        refresh={() => setRefresh((value) => value + 1)}
        refreshing={refreshingMail}
      />
      <footer
        aria-label="Mail status and pagination"
        className={`flex min-h-10 shrink-0 items-center gap-3 px-4 py-1 ${sidebar.pinned ? 'border-t border-border-strong/65 bg-sidebar' : 'bg-background'}`}
      >
        <MailActivityStatus
          activity={mailCache.activity}
          accountId={accountId}
          notice={notice}
          dismissNotice={() => setNotice('')}
          failed={!!(folderResult.error || list.error || unreachable.length)}
          fallback={
            folderResult.error || list.error
              ? list.value
                ? 'Couldn’t refresh your mail. Showing saved messages.'
                : 'Your mail couldn’t be loaded.'
              : unreachable.length
                ? `Couldn’t refresh ${unreachable.join(' or ')}. Showing saved messages.`
                : refreshingMail
                  ? list.value
                    ? 'Refreshing mail…'
                    : 'Loading mail…'
                  : ''
          }
          refresh={() => setRefresh((value) => value + 1)}
          refreshing={list.fetching}
        />
        {!settingsOpen &&
          !calendarOpen &&
          folderId &&
          !importantFirst &&
          !peopleSearch &&
          (!readerOpen || split) &&
          !showProjects &&
          !showContacts &&
          !showNotes &&
          !showRaindrop &&
          !showJira &&
          !showZephyr &&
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
                  if (!split) closeMessage()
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
                    : (fetchedList.value?.emails.length ?? 0) <= pageSize)
                }
                onClick={() => {
                  setPage((n) => n + 1)
                  mailSearch.forgetReturn()
                  if (messageList.current) messageList.current.scrollTop = 0
                  if (!split) closeMessage()
                }}
              >
                Next <ChevronRight size={14} className="inline-block" aria-hidden />
              </button>
            </nav>
          )}
      </footer>
      <JiraAlerts
        showing={showJira && !settingsOpen && !calendarOpen}
        openJira={() => openPanel('jira')}
      />
      {trackDialog?.accountId === accountId &&
        ('messages' in trackDialog ? (
          <TrackDialog
            tracking={tracking}
            messages={trackDialog.messages}
            inbox={canUseSmart ? regularEntries : []}
            ownAddresses={ownAddresses}
            close={closeTrackDialog}
            onTracked={(name) => {
              clearSelection()
              setNotice(`Tracking in ${name}.`)
            }}
          />
        ) : (
          tracking.topics
            .filter(({ id }) => id === trackDialog.topicId)
            .map((topic) => (
              <EditTopicDialog
                key={topic.id}
                tracking={tracking}
                topic={topic}
                close={closeTrackDialog}
                onStop={() => {
                  closeTrackDialog()
                  stopTopic(topic)
                }}
              />
            ))
        ))}
      {clearingSender && senders.available && (
        <ClearSenderDialog
          key={clearingSender.address}
          sender={clearingSender}
          senders={senders}
          close={() => setClearingSender(undefined)}
        />
      )}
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
              tracking.reload()
            }}
            commands={projects}
          />
        ) : cleanupEnabled ? (
          <SenderCleanupDialog
            key={accountId + ':' + selected}
            cleanup={cleanupIn(cleanup, combined ? accountOf(selected) : undefined)}
            initialSender={message.value.from?.[0]?.email ?? ''}
            accountName={memberFor(selected)?.name || 'this account'}
            close={closeMessageDialog}
            onSaved={(sender) => setNotice('Sender cleanup rule created for ' + sender + '.')}
            manage={() => {
              setManagedAccount(memberFor(selected)?.id ?? '')
              openCleanupSettings()
            }}
          />
        ) : null)}
    </main>
  )
}
