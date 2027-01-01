import { Channel, isTauri } from '@tauri-apps/api/core'
import { invoke } from './event-log/invoke'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AccountOnboarding } from './AccountOnboarding'
import { useBeforeRestart } from './before-restart'
import { useCalendarSubscriptions } from './CalendarSubscriptions'
import { useCallAlerts } from './notch/calls'
import { lazyScreen } from './lazy-screen'
import { WorkspaceLoading } from './LoadingStates'
import { NativeMailCache } from './native-mail-cache'
import type {
  NativeMailProvider as MailProvider,
  NativeJmap,
  NativeMailServices,
  NativeSession,
} from './native-mail/contracts'
import { combineMailAccounts } from './native-mail/accounts/combined-accounts'
import { combinedAccountId, gmailAccounts } from './native-mail/combined-ids'
import { carryPreferences } from './native-mail/accounts/combined-preferences'
import { mergeMailSession } from './native-mail/accounts/sessions'
import { NativeMailProvider } from './native-mail/runtime'
import { createNativeMailServices } from './native-mail/services'
import { MailWorkspace } from './native-mail/workspace/MailWorkspace'
import { projectCommands } from './Projects'
import { WorkspacePlannerProvider } from './planning/runtime'
import type { CalendarRequest } from './calendar'

const CalendarWorkspace = lazyScreen(() =>
  import('./CalendarWorkspace').then((m) => m.CalendarWorkspace),
)
const ContactsDirectory = lazyScreen(() =>
  import('./ContactsDirectory').then((m) => m.ContactsDirectory),
)

const nativeServices = createNativeMailServices(invoke, (receive) => new Channel<string>(receive))
export function JmapWorkspace({
  back,
  client,
  services: suppliedServices = nativeServices,
}: {
  back: () => void
  client?: NativeJmap
  services?: NativeMailServices
}) {
  const ownServices = useMemo(
    () => (client ? { ...suppliedServices, jmap: client } : suppliedServices),
    [client, suppliedServices],
  )
  const { gmail, jmap } = ownServices
  const [mailCache] = useState(() => new NativeMailCache())
  const [cacheReady, setCacheReady] = useState(false)
  const [session, showSession] = useState<NativeSession | null>(null)
  const setSession = useCallback((next: NativeSession | null) => {
    if (next) carryPreferences(next)
    showSession(next)
  }, [])
  // Several Gmail accounts are one mailbox. The list only changes when an account does.
  const members = session ? gmailAccounts(session) : []
  const memberScope = JSON.stringify(members)
  const services = useMemo(
    () =>
      members.length > 1
        ? combineMailAccounts(
            {
              ...ownServices,
              projects: ownServices.projects ?? projectCommands,
              cleanup: ownServices.cleanup ?? invoke,
            },
            members,
            mailCache,
          )
        : ownServices,
    // The scope stands for the members.
    [ownServices, mailCache, memberScope],
  )
  const [restoring, setRestoring] = useState(!client && isTauri())
  const [restoreError, setRestoreError] = useState('')
  const [restoreRevision, setRestoreRevision] = useState(0)
  useEffect(() => {
    if (client || !isTauri()) return
    let canceled = false
    setRestoring(true)
    setRestoreError('')
    void gmail
      .restore()
      .then((saved) => {
        if (canceled) return
        if (saved) {
          setProvider('gmail')
          setSession(mergeMailSession(null, saved, 'gmail'))
        }
      })
      .catch((cause: unknown) => {
        if (!canceled)
          setRestoreError(
            typeof cause === 'string'
              ? cause
              : 'Could not restore your Gmail sign-in. Unlock your system credential store and try again, or connect your account below.',
          )
      })
      .finally(() => {
        if (!canceled) setRestoring(false)
      })
    return () => {
      canceled = true
    }
  }, [client, gmail, restoreRevision, setSession])
  const [offlineContacts, setOfflineContacts] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [calendarVisited, setCalendarVisited] = useState(false)
  const [calendarRequest, setCalendarRequest] = useState<CalendarRequest>()
  const calendarSync = useCalendarSubscriptions()
  useCallAlerts(calendarSync.events)
  const calendarOpener = useRef<HTMLElement | null>(null)
  const [provider, setProvider] = useState<MailProvider>(client ? 'jmap' : 'gmail')
  useEffect(() => {
    let active = true
    if (session)
      void Promise.all(
        (['gmail', 'jmap'] as const).map((kind) =>
          mailCache.restore(kind, [
            ...session.accounts
              .filter((account) => (account.provider ?? provider) === kind)
              .map((account) => account.id),
            ...(kind === 'gmail' && gmailAccounts(session).length > 1 ? [combinedAccountId] : []),
          ]),
        ),
      ).then(() => {
        if (active) setCacheReady(true)
      })
    return () => {
      active = false
    }
  }, [mailCache, provider, session])
  useEffect(() => {
    const flush = () => void mailCache.flush()
    const visibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', visibility)
      flush()
    }
  }, [mailCache])
  useBeforeRestart(async () => {
    if (!(await mailCache.activity.settled(60_000)))
      return 'Mail is still being sent or changed. Try again in a moment.'
    await mailCache.flush()
    return true
  })
  const active = client ?? (provider === 'gmail' ? gmail : jmap)
  const openCalendar = (request?: CalendarRequest) => {
    if (request) setCalendarRequest(request)
    if (calendarOpen) return
    calendarOpener.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    setCalendarVisited(true)
    setCalendarOpen(true)
  }
  const closeCalendar = () => {
    setCalendarOpen(false)
    requestAnimationFrame(() => calendarOpener.current?.focus())
  }
  return (
    <WorkspacePlannerProvider viewCalendar={(date) => openCalendar({ date, sequence: Date.now() })}>
      <NativeMailProvider services={services} cache={mailCache}>
        <div className="h-full min-h-0 flex-1">
          <div
            className="h-full min-h-0"
            hidden={calendarOpen && !session}
            inert={calendarOpen && !session}
          >
            {restoring || (session && !cacheReady) ? (
              <WorkspaceLoading />
            ) : session ? (
              <MailWorkspace
                client={active}
                clientForProvider={(kind) => (kind === 'jmap' && client ? client : services[kind])}
                session={session}
                provider={provider}
                updateSession={setSession}
                leave={() => {
                  setCacheReady(false)
                  setSession(null)
                }}
                calendarOpen={calendarOpen}
                openCalendar={openCalendar}
                onNavigateMail={() => setCalendarOpen(false)}
                calendarContent={() =>
                  calendarVisited ? (
                    <CalendarWorkspace
                      embedded
                      active={calendarOpen}
                      close={closeCalendar}
                      sync={calendarSync}
                      request={calendarRequest}
                      googleAccount={provider === 'gmail' ? session.accounts[0]?.name : undefined}
                    />
                  ) : undefined
                }
              />
            ) : offlineContacts && !client ? (
              <main className="grid h-full min-h-0 bg-background pt-[var(--titlebar-height)]">
                <ContactsDirectory close={() => setOfflineContacts(false)} />
              </main>
            ) : (
              <AccountOnboarding
                canConnect={isTauri() || Boolean(client)}
                client={active}
                provider={provider}
                setProvider={client ? undefined : setProvider}
                complete={(connected) => setSession(mergeMailSession(null, connected, provider))}
                back={back}
                contacts={client ? undefined : () => setOfflineContacts(true)}
                calendar={client ? undefined : openCalendar}
                restoreError={restoreError}
                retryRestore={() => setRestoreRevision((value) => value + 1)}
              />
            )}
          </div>
          {calendarOpen && !session && (
            <CalendarWorkspace
              close={closeCalendar}
              sync={calendarSync}
              request={calendarRequest}
            />
          )}
        </div>
      </NativeMailProvider>
    </WorkspacePlannerProvider>
  )
}
