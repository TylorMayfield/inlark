import { Channel, convertFileSrc, isTauri } from '@tauri-apps/api/core'
import { invoke, reportCrash, watchForMistakes } from './event-log/invoke'
import { Notice } from '@inlark/ui'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { isTauriPreview } from './tauri-build'
import { CodexControls } from './CodexControls'
import { createLocalToolServices } from './local-tools/services'
import { LocalToolsProvider } from './local-tools/runtime'
import { AppUpdateProvider } from './app-update/runtime'
import { createAppUpdateServices } from './app-update/services'
import { createSpotifyServices } from './spotify/services'
import { SpotifyProvider } from './spotify/runtime'
import { createWeatherServices } from './weather/services'
import { WeatherProvider } from './weather/runtime'
import { NotchProvider } from './notch/runtime'
import { WindowTop } from './WindowTop'
import { createStorageServices } from './storage/services'
import { StorageProvider } from './storage/runtime'
import { createDockerServices } from './docker/services'
import { DockerProvider } from './docker/runtime'
import { createJiraServices } from './jira/services'
import { JiraProvider } from './jira/runtime'
import { createNotesServices } from './notes/services'
import { NotesProvider } from './notes/runtime'
import { createRaindropServices } from './raindrop/services'
import { RaindropProvider } from './raindrop/runtime'
import { createZephyrServices } from './zephyr/services'
import { ZephyrProvider } from './zephyr/runtime'
import { AppContextMenus } from './ContextMenus'
import { WorkspaceLoading } from './LoadingStates'
import '@inlark/ui/styles.css'
import './styles.css'
import './inbox-notch.css'

class ErrorBoundary extends React.Component<
  { children: React.ReactNode; liveRust?: boolean },
  { error: boolean }
> {
  state = { error: false }
  static getDerivedStateFromError() {
    return { error: true }
  }
  componentDidCatch(cause: unknown) {
    reportCrash(cause)
  }
  render() {
    return this.state.error ? (
      <main className="grid h-full min-h-screen place-items-center bg-background">
        <Notice
          layout="page"
          title="inlark ran into a problem and stopped."
          action={{ label: 'Reload inlark', run: () => location.reload() }}
        >
          {this.props.liveRust
            ? 'If you were writing in Gmail, look in Drafts after reloading for what was saved.'
            : 'Your saved drafts are safe on this device.'}
        </Notice>
      </main>
    ) : (
      this.props.children
    )
  }
}
// The sample workspace is a second, complete mail interface. The desktop app never needs it.
const loadSample = () => import('./SampleWorkspace')
const SampleWorkspace = React.lazy(() =>
  loadSample().then(({ SampleWorkspace }) => ({ default: SampleWorkspace })),
)
const JmapWorkspace = React.lazy(() =>
  import('./JmapWorkspace').then(({ JmapWorkspace }) => ({ default: JmapWorkspace })),
)
const localToolServices = createLocalToolServices(invoke, isTauri())
const storageServices = createStorageServices(invoke, isTauri())
const appUpdateServices = createAppUpdateServices(invoke)
const spotifyServices = createSpotifyServices(invoke)
const weatherServices = createWeatherServices(invoke)
const jiraServices = createJiraServices(invoke, (receive) => new Channel(receive))
const notesServices = createNotesServices(invoke, (receive) => new Channel(receive), convertFileSrc)
const raindropServices = createRaindropServices(invoke)
const zephyrServices = createZephyrServices(invoke)
const dockerServices = createDockerServices(invoke, isTauri())

const onMac = /Mac/.test(navigator.platform)

function DesktopRoot() {
  const native = isTauriPreview && isTauri()
  const [live, setLive] = React.useState(
    native || (isTauriPreview && new URLSearchParams(location.search).has('onboarding')),
  )
  if (live) {
    const workspace = (
      <ErrorBoundary liveRust>
        <React.Suspense fallback={<WorkspaceLoading />}>
          <DockerProvider services={dockerServices}>
            <LocalToolsProvider services={localToolServices}>
              <CodexControls>
                <JiraProvider services={jiraServices}>
                  <ZephyrProvider services={zephyrServices}>
                    <NotesProvider services={notesServices}>
                      <RaindropProvider services={raindropServices}>
                        <JmapWorkspace back={() => setLive(false)} />
                      </RaindropProvider>
                    </NotesProvider>
                  </ZephyrProvider>
                </JiraProvider>
              </CodexControls>
            </LocalToolsProvider>
          </DockerProvider>
        </React.Suspense>
      </ErrorBoundary>
    )
    return native && onMac ? (
      <NotchProvider>
        <SpotifyProvider services={spotifyServices}>
          <WeatherProvider services={weatherServices}>
            <AppUpdateProvider services={appUpdateServices}>
              <WindowTop>{workspace}</WindowTop>
            </AppUpdateProvider>
          </WeatherProvider>
        </SpotifyProvider>
      </NotchProvider>
    ) : (
      workspace
    )
  }

  const sample = (
    <>
      {/* Drags the window like a native title bar, on every screen including the error page. */}
      <div
        aria-hidden
        className="titlebar fixed inset-x-0 top-0 h-(--titlebar-height) bg-sidebar [app-region:drag]"
      />
      {isTauriPreview && (
        <aside
          aria-label="Tauri preview"
          className="flex flex-none items-center justify-center gap-3 border-b border-border-strong bg-sidebar px-3 py-1.5 text-center text-xs text-foreground"
        >
          Tauri preview · Sample mail only.
          <button
            className="rounded px-2 py-1 underline hover:bg-hover"
            onClick={() => setLive(true)}
          >
            {native ? 'Connect an account' : 'Preview onboarding'}
          </button>
        </aside>
      )}
      <div className={isTauriPreview ? 'min-h-0 flex-1' : 'contents'}>
        <ErrorBoundary>
          <React.Suspense fallback={null}>
            <SampleWorkspace />
          </React.Suspense>
        </ErrorBoundary>
      </div>
    </>
  )
  return native && onMac ? (
    // The sample has no account, so its notch stays empty.
    <WindowTop notch={false}>
      <div className="flex h-full flex-col">{sample}</div>
    </WindowTop>
  ) : (
    sample
  )
}

const root = document.getElementById('root')!
const native = isTauriPreview && isTauri()
if (native) watchForMistakes()
if (isTauriPreview) root.classList.add('flex', 'flex-col')
function render() {
  createRoot(root).render(
    <React.StrictMode>
      <AppContextMenus>
        <StorageProvider services={storageServices}>
          <DesktopRoot />
        </StorageProvider>
      </AppContextMenus>
    </React.StrictMode>,
  )
}
// Real account data is never written to the sample/Electron browser cache.
if (native) render()
else
  void loadSample()
    .then(({ restoreCache }) => restoreCache())
    // Start without the saved cache; if the code itself is missing, the error page says so.
    .catch((cause: unknown) => console.error('Could not restore the sample workspace', cause))
    .then(render)
