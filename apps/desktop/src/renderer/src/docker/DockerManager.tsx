import {
  Box,
  FileText,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Square,
  Trash2,
  X,
} from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import type {
  ContainerAction,
  CleanupItem,
  DockerContainer,
  DockerOverview,
  DockerResources,
} from './contracts'
import { canDeleteContainer, cleanupCandidates, containerActions, filterContainers } from './model'
import { useDockerServices } from './runtime'
import { CleanupDialog, type CleanupReview } from './CleanupDialog'
import { ResourceList, dockerButton as button } from './ResourceList'
import { DockerLoading } from './DockerLoading'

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

export function DockerManager({
  tools,
  onStatusChange,
}: {
  tools: () => void
  onStatusChange?: (connected: boolean | null) => void
}) {
  const services = useDockerServices()
  const [snapshot, setSnapshot] = useState<DockerOverview>()
  const [resources, setResources] = useState<DockerResources>()
  const resourceContext = useRef<string | undefined>(undefined)
  const [storageError, setStorageError] = useState('')
  const [tab, setTab] = useState<'container' | 'image' | 'volume'>('container')
  const [review, setReview] = useState<CleanupReview>()
  const [checking, setChecking] = useState(false)
  const [busy, setBusy] = useState<
    { id: string; action: ContainerAction } | 'desktop' | 'remove' | null
  >(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [operationError, setOperationError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'running' | 'stopped'>('all')
  const [logs, setLogs] = useState<{ container: DockerContainer; context: string }>()
  const reviewing = useRef(false)
  const focusFallback = useRef<HTMLDivElement>(null)
  const storageCheckedAt = useRef(0)
  const lock = useRef(false)
  const logsOpener = useRef<HTMLButtonElement | null>(null)
  const live = useRef(true)

  async function refresh(manual = false, readStorage = false) {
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
        setSnapshot((current) =>
          !result.connected && current?.context === result.context
            ? { ...result, containers: current.containers }
            : result,
        )
        setLogs((current) =>
          current &&
          (current.context !== result.context ||
            !result.containers.some((item) => item.id === current.container.id))
            ? undefined
            : current,
        )
        setError('')
        if (resourceContext.current !== result.context) setResources(undefined)
        if (
          result.connected &&
          result.context &&
          (readStorage ||
            resourceContext.current !== result.context ||
            Date.now() - storageCheckedAt.current > 60_000)
        ) {
          try {
            const inventory = await services.resources(result.context)
            if (live.current) {
              setResources(inventory)
              resourceContext.current = result.context
              storageCheckedAt.current = Date.now()
              setStorageError('')
            }
          } catch (cause) {
            if (live.current) {
              storageCheckedAt.current = 0
              setStorageError(errorText(cause))
            }
          }
        }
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
      if (!document.hidden && !reviewing.current) void refresh()
    }, 15_000)
    return () => {
      live.current = false
      window.clearInterval(timer)
    }
  }, [services])

  useEffect(() => {
    onStatusChange?.(error ? false : (snapshot?.connected ?? null))
  }, [snapshot?.connected, error, onStatusChange])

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

  function reviewRemoval(items: CleanupItem[], cleanup: boolean, opener: HTMLButtonElement) {
    if (lock.current || !snapshot?.context) return
    reviewing.current = true
    setReview({ context: snapshot.context, items, cleanup, opener })
  }

  function closeReview() {
    reviewing.current = false
    setReview(undefined)
  }

  async function remove(items: CleanupItem[]) {
    if (lock.current || !review) return
    lock.current = true
    setBusy('remove')
    setOperationError('')
    setNotice('')
    try {
      const result = await services.remove(
        review.context,
        items.map(({ kind, id }) => ({ kind, id })),
      )
      if (live.current) {
        const count = result.removed.length
        setNotice(`${count} item${count === 1 ? '' : 's'} deleted from ${review.context}.`)
        if (result.failed.length) {
          setOperationError(
            result.failed
              .slice(0, 3)
              .map(
                ({ target, message }) =>
                  `${items.find((item) => item.kind === target.kind && item.id === target.id)?.name || target.id}: ${message}`,
              )
              .join(' ') +
              (result.failed.length > 3
                ? ` ${result.failed.length - 3} more items were kept.`
                : ''),
          )
        }
        closeReview()
      }
    } catch (cause) {
      if (live.current) {
        setOperationError(errorText(cause))
        closeReview()
      }
    } finally {
      lock.current = false
      if (live.current) {
        setBusy(null)
        void refresh(false, true)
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
  const candidates = cleanupCandidates(
    snapshot?.containers || [],
    storageError ? undefined : resources,
  )
  const running = snapshot?.containers.filter((item) => item.state === 'running').length || 0
  const blocked = checking || Boolean(busy) || !snapshot?.connected || Boolean(error)
  return (
    <div ref={focusFallback} tabIndex={-1} className="grid gap-5 outline-none">
      <div className="flex flex-wrap justify-end gap-3">
        <div className="flex gap-2">
          {services.available &&
            snapshot?.canOpenDesktop &&
            (!snapshot.connected || Boolean(error)) && (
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
            onClick={() => void refresh(true, true)}
          >
            <RefreshCw
              size={13}
              className={checking ? 'animate-spin motion-reduce:animate-none' : ''}
              aria-hidden
            />
            {checking ? 'Refreshing…' : 'Refresh'}
          </button>
          {services.available && (
            <button
              type="button"
              className={button}
              disabled={blocked || !candidates.length}
              onClick={(event) => reviewRemoval(candidates, true, event.currentTarget)}
            >
              <Trash2 size={13} aria-hidden />
              Clean up…
            </button>
          )}
          <button type="button" className={button} onClick={tools}>
            Manage Docker
          </button>
        </div>
      </div>
      {!services.available ? (
        <p className="rounded-lg border border-border-strong bg-surface p-5 text-[12px] text-muted">
          Open the desktop app to manage Docker containers.
        </p>
      ) : !snapshot && !error ? (
        <DockerLoading shell />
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
      ) : !snapshot.connected && !snapshot.containers.length && !resources ? (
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
          <div className="flex flex-wrap items-center gap-4 border-b border-border">
            <div role="group" aria-label="Docker resources" className="flex flex-wrap gap-4">
              {(['container', 'image', 'volume'] as const).map((kind) => (
                <button
                  type="button"
                  key={kind}
                  aria-pressed={tab === kind}
                  onClick={() => {
                    setTab(kind)
                    setQuery('')
                  }}
                  className={`flex min-h-10 items-center gap-2 border-b-2 pb-2 text-[12px] font-medium capitalize focus-visible:outline-2 ${tab === kind ? 'border-primary-solid text-strong' : 'border-transparent text-muted hover:text-strong'}`}
                >
                  {kind}s
                  <span className="rounded bg-selected px-1.5 py-0.5 text-[10px] tabular-nums text-secondary">
                    {kind === 'container'
                      ? snapshot.containers.length
                      : kind === 'image'
                        ? (resources?.images.length ?? '—')
                        : (resources?.volumes.length ?? '—')}
                  </span>
                </button>
              ))}
            </div>
            {snapshot.serverVersion && (
              <span className="ml-auto pb-2 text-[11px] text-faint">
                Engine {snapshot.serverVersion}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
            <p>
              {tab === 'container'
                ? `${running} running · ${snapshot.containers.length - running} stopped`
                : tab === 'image'
                  ? 'Images shared by your containers. Sizes may include shared layers.'
                  : 'Persistent data stored by Docker. Unused volumes may still contain valuable files.'}
            </p>
            {checking && (
              <span role="status" className="text-faint">
                Refreshing…
              </span>
            )}
          </div>
          {!snapshot.connected && (
            <p role="status" className="text-[12px] text-muted">
              Docker is offline. Showing the last loaded items. Start Docker and refresh to manage
              them.
            </p>
          )}
          {storageError && (
            <p role="alert" className="text-[12px] text-danger">
              {storageError} Container controls are still available.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <label className="input-group min-w-40 flex-1">
              <Search size={14} aria-hidden />
              <input
                type="search"
                aria-label={`Find ${tab}s`}
                placeholder={`Find ${tab === 'container' ? 'a container or image' : `a ${tab}`}…`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            {tab === 'container' && (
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
            )}
          </div>
          {tab !== 'container' ? (
            <ResourceList
              kind={tab}
              resources={resources}
              query={query}
              blocked={blocked || Boolean(storageError)}
              loading={checking && !resources && !storageError}
              remove={(item, opener) => reviewRemoval([item], false, opener)}
            />
          ) : (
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
                        <button
                          type="button"
                          className={button + ' text-danger'}
                          disabled={blocked || !canDeleteContainer(container.state)}
                          title={
                            canDeleteContainer(container.state)
                              ? 'Delete container'
                              : 'Stop this container before deleting it'
                          }
                          aria-label={`Delete container ${container.name}`}
                          onClick={(event) =>
                            reviewRemoval(
                              [
                                {
                                  kind: 'container',
                                  id: container.id,
                                  name: container.name,
                                  detail: container.image,
                                },
                              ],
                              false,
                              event.currentTarget,
                            )
                          }
                        >
                          <Trash2 size={12} aria-hidden />
                          Delete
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
                              {pending?.action === action
                                ? busyLabels[action]
                                : actionLabels[action]}
                            </button>
                          )
                        })}
                      </div>
                    </article>
                  )
                })
              )}
            </div>
          )}
        </>
      )}
      <div aria-live="polite" className="min-h-5 text-[12px] leading-relaxed">
        {notice && <p className="text-secondary">{notice}</p>}
        {(error || operationError) && (
          <p role="alert" className="mt-1 text-danger">
            {error || operationError}
          </p>
        )}
        {!notice && !error && !operationError && (
          <p className="text-faint">
            Containers refresh every 15 seconds. Storage refreshes every minute.
          </p>
        )}
      </div>
      {review && (
        <CleanupDialog
          review={review}
          fallbackFocus={focusFallback}
          busy={busy === 'remove'}
          close={closeReview}
          confirm={(items) => void remove(items)}
        />
      )}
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
