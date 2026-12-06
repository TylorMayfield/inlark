import { Box, FileText, Play, RefreshCw, RotateCw, Search, Square, X } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import type { ContainerAction, DockerContainer, DockerOverview } from './contracts'
import { containerActions, filterContainers } from './model'
import { useDockerServices } from './runtime'

const button =
  'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-raised px-3 py-1.5 text-[12px] font-medium text-secondary hover:bg-hover focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-40'
const actionLabels = { start: 'Start', stop: 'Stop', restart: 'Restart' }
const actionIcons = { start: Play, stop: Square, restart: RotateCw }
const busyLabels = { start: 'Starting…', stop: 'Stopping…', restart: 'Restarting…' }
const errorText = (error: unknown) =>
  typeof error === 'string' && error.length < 400
    ? error
    : 'Couldn’t connect to Docker. Refresh to try again.'

function ContainerLogs({
  container,
  context,
  close,
}: {
  container: DockerContainer
  context: string
  close: () => void
}) {
  const services = useDockerServices()
  const [output, setOutput] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [revision, setRevision] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    let active = true
    setBusy(true)
    setError('')
    void services
      .logs(context, container.id)
      .then(
        (value) => {
          if (active) setOutput(value)
        },
        (cause) => {
          if (active) setError(errorText(cause))
        },
      )
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [container.id, context, revision, services])
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])
  return (
    <section
      aria-label={`Logs for ${container.name}`}
      className="overflow-hidden rounded-lg border border-border-strong bg-surface/40"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h4
            ref={heading}
            tabIndex={-1}
            className="text-[12px] font-medium text-strong outline-none"
          >
            {container.name}
          </h4>
          <p className="mt-1 text-[10px] text-faint">Logs · {context} · last 200 lines</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() => setRevision((n) => n + 1)}
          >
            <RefreshCw size={12} aria-hidden />
            Refresh logs
          </button>
          <button
            type="button"
            aria-label="Close logs"
            className="rounded-md p-2 text-muted hover:bg-hover focus-visible:outline-2"
            onClick={close}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      </header>
      {error && (
        <p role="alert" className="px-4 py-3 text-[12px] text-danger">
          {error}
        </p>
      )}
      {busy && output === undefined ? (
        <p role="status" className="p-4 text-[12px] text-muted">
          Loading logs…
        </p>
      ) : (
        <pre
          tabIndex={0}
          aria-label="Container log output"
          aria-busy={busy}
          className="max-h-80 overflow-auto whitespace-pre-wrap break-all bg-background p-4 font-mono text-[11px] leading-relaxed text-secondary"
        >
          {output || (error ? 'No logs loaded.' : 'This container hasn’t written any logs yet.')}
        </pre>
      )}
    </section>
  )
}

export function DockerManager({ tools }: { tools: () => void }) {
  const services = useDockerServices()
  const [snapshot, setSnapshot] = useState<DockerOverview>()
  const [checking, setChecking] = useState(false)
  const [busy, setBusy] = useState<{ id: string; action: ContainerAction } | 'desktop' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [operationError, setOperationError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'running' | 'stopped'>('all')
  const [logs, setLogs] = useState<{ container: DockerContainer; context: string }>()
  const lock = useRef(false)
  const logsOpener = useRef<HTMLButtonElement | null>(null)
  const live = useRef(true)

  async function refresh(manual = false) {
    if (lock.current || !services.available) return
    lock.current = true
    setChecking(true)
    if (manual) {
      setNotice('')
      setOperationError('')
    }
    try {
      const result = await services.overview()
      if (live.current) {
        setSnapshot(result)
        setLogs((current) =>
          current &&
          (current.context !== result.context ||
            !result.containers.some((item) => item.id === current.container.id))
            ? undefined
            : current,
        )
        setError('')
      }
    } catch (cause) {
      if (live.current) setError(errorText(cause))
    } finally {
      lock.current = false
      if (live.current) setChecking(false)
    }
  }

  useEffect(() => {
    live.current = true
    void refresh()
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh()
    }, 15_000)
    return () => {
      live.current = false
      window.clearInterval(timer)
    }
  }, [services])

  async function act(container: DockerContainer, action: ContainerAction) {
    if (lock.current || !snapshot?.context) return
    lock.current = true
    setBusy({ id: container.id, action })
    setOperationError('')
    setError('')
    setNotice('')
    try {
      await services.action(snapshot.context, container.id, action)
      if (live.current)
        setNotice(`${actionLabels[action]} completed for ${container.name} in ${snapshot.context}.`)
    } catch (cause) {
      if (live.current) setOperationError(errorText(cause))
    } finally {
      lock.current = false
      if (live.current) {
        setBusy(null)
        void refresh()
      }
    }
  }

  async function openDesktop() {
    if (busy) return
    setBusy('desktop')
    setError('')
    setOperationError('')
    setNotice('')
    try {
      await services.openDesktop()
      if (live.current)
        setNotice('Docker is starting. Containers will appear when its engine is ready.')
    } catch (cause) {
      if (live.current) setOperationError(errorText(cause))
    } finally {
      if (live.current) {
        setBusy(null)
        void refresh()
      }
    }
  }

  const items = filterContainers(snapshot?.containers || [], query, filter)
  const running = snapshot?.containers.filter((item) => item.state === 'running').length || 0
  const blocked = checking || Boolean(busy) || !snapshot?.connected || Boolean(error)
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[12px] text-secondary">
          <span
            className={`size-1.5 rounded-full ${snapshot?.connected && !error ? 'bg-green' : 'bg-faint'}`}
            aria-hidden
          />
          {snapshot?.connected && !error
            ? 'Docker is running'
            : checking && !snapshot
              ? 'Connecting to Docker…'
              : !snapshot || error
                ? 'Docker status unavailable'
                : 'Docker is offline'}
          {snapshot?.context && <span className="text-faint">· {snapshot.context}</span>}
        </div>
        <div className="flex gap-2">
          {services.available &&
            (!snapshot || snapshot.canOpenDesktop) &&
            (!snapshot?.connected || Boolean(error)) && (
              <button
                type="button"
                className={button}
                disabled={Boolean(busy)}
                onClick={() => void openDesktop()}
              >
                <Play size={13} aria-hidden />
                {busy === 'desktop' ? 'Starting…' : 'Start Docker'}
              </button>
            )}
          <button
            type="button"
            className={button}
            disabled={checking || Boolean(busy) || !services.available}
            onClick={() => void refresh(true)}
          >
            <RefreshCw
              size={13}
              className={checking ? 'animate-spin motion-reduce:animate-none' : ''}
              aria-hidden
            />
            {checking ? 'Refreshing…' : 'Refresh'}
          </button>
          <button type="button" className={button} onClick={tools}>
            Manage Docker
          </button>
        </div>
      </div>
      {!services.available ? (
        <p className="rounded-lg border border-border-strong bg-surface p-5 text-[12px] text-muted">
          Open the desktop app to manage Docker containers.
        </p>
      ) : !snapshot ? (
        <div className="rounded-lg border border-border-strong bg-surface/40 p-6">
          <Box size={24} className="mb-4 text-faint" aria-hidden />
          <h3 className="text-[14px] font-medium text-strong">
            {error ? 'Docker status couldn’t be checked' : 'Checking Docker…'}
          </h3>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            {error
              ? 'Start Docker Desktop, then refresh to see your containers.'
              : 'Your containers will appear once Docker is ready.'}
          </p>
        </div>
      ) : !snapshot.connected ? (
        <div className="rounded-lg border border-border-strong bg-surface/40 p-6">
          <Box size={24} className="mb-4 text-faint" aria-hidden />
          <h3 className="text-[14px] font-medium text-strong">
            {snapshot.installed
              ? 'Start Docker to see your containers'
              : 'Make room for your containers'}
          </h3>
          <p className="mt-2 max-w-lg text-[12px] leading-relaxed text-muted">{snapshot.message}</p>
          {!snapshot.installed && !snapshot.canOpenDesktop && (
            <button type="button" className={button + ' mt-4'} onClick={tools}>
              Set up Docker
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
            <span>
              <strong className="font-medium text-strong">
                {snapshot?.containers.length || 0}
              </strong>{' '}
              containers
            </span>
            <span>
              <strong className="font-medium text-strong">{running}</strong> running
            </span>
            {snapshot?.serverVersion && (
              <span className="ml-auto text-faint">Engine {snapshot.serverVersion}</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex min-w-40 flex-1 items-center gap-2 rounded-md border border-border-strong bg-surface px-3 py-2 text-muted">
              <Search size={14} aria-hidden />
              <input
                type="search"
                aria-label="Find containers"
                placeholder="Find a container or image…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="min-w-0 flex-1 border-0 bg-transparent p-0 text-[12px] shadow-none outline-none"
              />
            </label>
            <div
              role="group"
              aria-label="Filter containers"
              className="flex gap-0.5 rounded-md border border-border-strong bg-surface p-0.5"
            >
              {(['all', 'running', 'stopped'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={filter === item}
                  onClick={() => setFilter(item)}
                  className={`rounded px-2.5 py-1.5 text-[11px] capitalize focus-visible:outline-2 ${filter === item ? 'bg-selected text-strong' : 'text-muted hover:bg-hover'}`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
          <div
            aria-label="Containers"
            aria-busy={checking}
            className="overflow-hidden rounded-lg border border-border-strong bg-surface/40"
          >
            {!snapshot ? (
              <p role="status" className="p-8 text-center text-[12px] text-muted">
                {error
                  ? 'Couldn’t load your containers. Refresh to try again.'
                  : 'Loading your containers…'}
              </p>
            ) : !items.length ? (
              <div className="px-5 py-10 text-center">
                <Box size={25} className="mx-auto mb-3 text-faint" aria-hidden />
                <p className="text-[13px] font-medium text-secondary">
                  {query || filter !== 'all' ? 'No matching containers' : 'No containers yet'}
                </p>
                <p className="mt-2 text-[12px] text-muted">
                  {query || filter !== 'all'
                    ? 'Try another search or filter.'
                    : 'Containers you create in Docker will appear here.'}
                </p>
              </div>
            ) : (
              items.map((container) => {
                const pending =
                  busy && typeof busy !== 'string' && busy.id === container.id ? busy : null
                return (
                  <article
                    key={container.id}
                    aria-label={container.name}
                    className="border-t border-border p-4 first:border-t-0"
                  >
                    <div className="flex items-start gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-md border border-border-strong bg-raised text-muted">
                        <Box size={15} aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <h3 className="break-all text-[12px] font-medium text-strong">
                            {container.name}
                          </h3>
                          <span
                            className={`text-[10px] ${container.state === 'running' ? 'text-green' : 'text-muted'}`}
                          >
                            {pending ? busyLabels[pending.action] : container.status}
                          </span>
                        </div>
                        <p className="mt-1.5 break-all font-mono text-[10px] text-muted">
                          {container.image}
                        </p>
                        {container.ports && (
                          <p className="mt-1.5 break-all font-mono text-[10px] text-faint">
                            {container.ports}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        className={button}
                        disabled={blocked}
                        aria-label={`View logs for ${container.name}`}
                        onClick={(event) => {
                          logsOpener.current = event.currentTarget
                          if (snapshot.context) setLogs({ container, context: snapshot.context })
                        }}
                      >
                        <FileText size={12} aria-hidden />
                        Logs
                      </button>
                      {containerActions(container.state).map((action) => {
                        const Icon = actionIcons[action]
                        return (
                          <button
                            key={action}
                            type="button"
                            className={button}
                            disabled={blocked}
                            aria-label={`${actionLabels[action]} ${container.name}`}
                            onClick={() => void act(container, action)}
                          >
                            <Icon size={12} aria-hidden />
                            {pending?.action === action ? busyLabels[action] : actionLabels[action]}
                          </button>
                        )
                      })}
                    </div>
                  </article>
                )
              })
            )}
          </div>
        </>
      )}
      <div aria-live="polite" className="min-h-5 text-[12px] leading-relaxed">
        {error || operationError ? (
          <p role="alert" className="text-danger">
            {error || operationError}
          </p>
        ) : notice ? (
          <p className="text-secondary">{notice}</p>
        ) : (
          <p className="text-faint">Refreshes every 15 seconds while this page is visible.</p>
        )}
      </div>
      {logs && (
        <ContainerLogs
          key={`${logs.context}:${logs.container.id}`}
          {...logs}
          close={() => {
            setLogs(undefined)
            requestAnimationFrame(() => logsOpener.current?.focus({ preventScroll: true }))
          }}
        />
      )}
    </div>
  )
}
