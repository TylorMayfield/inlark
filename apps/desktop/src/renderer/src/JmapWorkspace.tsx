import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AccountOnboarding } from './AccountOnboarding'
import { useCalendarSubscriptions } from './CalendarSubscriptions'
import { CalendarWorkspace } from './CalendarWorkspace'
import { ContactsDirectory } from './ContactsDirectory'
import { WorkspaceLoading } from './LoadingStates'
import { NativeMailCache } from './native-mail-cache'
import type {
  NativeMailProvider as MailProvider,
  NativeJmap,
  NativeMailServices,
  NativeSession,
} from './native-mail/contracts'
import { mergeMailSession } from './native-mail/accounts/sessions'
import { NativeMailProvider } from './native-mail/runtime'
import { createNativeMailServices } from './native-mail/services'
import { MailWorkspace } from './native-mail/workspace/MailWorkspace'
import type { CloneProgress, RepositoryServices } from './repositories/contracts'
import { RepositoryProvider } from './repositories/runtime'
import { createRepositoryServices } from './repositories/services'
import type { RevenueCatServices } from './revenuecat/contracts'
import { createRevenueCatServices } from './revenuecat/services'
import { RevenueCatProvider } from './revenuecat/runtime'
import { WorkspaceTasksProvider } from './tasks/useWorkspaceTasks'
import { WorkspacePlannerProvider } from './planning/runtime'
import type { CalendarRequest } from './calendar-tasks'

const revenueCatServices = createRevenueCatServices(invoke, isTauri())

const nativeServices = createNativeMailServices(invoke)
const repositoryServices = createRepositoryServices(
  invoke,
  isTauri(),
  (receive) => {
    const channel = new Channel<CloneProgress>()
    channel.onmessage = receive
    return channel
  },
  (receive) => {
    const channel = new Channel<string>()
    channel.onmessage = receive
    return channel
  },
)

export function JmapWorkspace({
  back,
  client,
  services: suppliedServices = nativeServices,
  repositories = repositoryServices,
  revenuecat = revenueCatServices,
}: {
  back: () => void
  client?: NativeJmap
  services?: NativeMailServices
  repositories?: RepositoryServices
  revenuecat?: RevenueCatServices
}) {
  const services = useMemo(
    () => (client ? { ...suppliedServices, jmap: client } : suppliedServices),
    [client, suppliedServices],
  )
  const { gmail, jmap } = services
  const [mailCache] = useState(() => new NativeMailCache())
  const [cacheReady, setCacheReady] = useState(false)
  const [session, setSession] = useState<NativeSession | null>(null)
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
  }, [client, gmail, restoreRevision])
  const [offlineContacts, setOfflineContacts] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [calendarVisited, setCalendarVisited] = useState(false)
  const [calendarRequest, setCalendarRequest] = useState<CalendarRequest>()
  const calendarSync = useCalendarSubscriptions()
  const calendarOpener = useRef<HTMLElement | null>(null)
  const [provider, setProvider] = useState<MailProvider>(client ? 'jmap' : 'gmail')
  useEffect(() => {
    let active = true
    if (session)
      void Promise.all(
        (['gmail', 'jmap'] as const).map((kind) =>
          mailCache.restore(
            kind,
            session.accounts
              .filter((account) => (account.provider ?? provider) === kind)
              .map((account) => account.id),
          ),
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
    <RevenueCatProvider services={revenuecat}>
      <RepositoryProvider services={repositories} persistent={repositories === repositoryServices}>
        <WorkspaceTasksProvider>
          <WorkspacePlannerProvider
            viewCalendar={(date) => openCalendar({ date, sequence: Date.now() })}
          >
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
                      clientForProvider={(kind) =>
                        kind === 'jmap' && client ? client : services[kind]
                      }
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
                      calendarContent={({ openTask }) =>
                        calendarVisited ? (
                          <CalendarWorkspace
                            embedded
                            active={calendarOpen}
                            close={closeCalendar}
                            sync={calendarSync}
                            request={calendarRequest}
                            openTask={openTask}
                            googleAccount={
                              provider === 'gmail' ? session.accounts[0]?.name : undefined
                            }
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
                      complete={(connected) =>
                        setSession(mergeMailSession(null, connected, provider))
                      }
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
        </WorkspaceTasksProvider>
      </RepositoryProvider>
    </RevenueCatProvider>
  )
}
