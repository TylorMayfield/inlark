import type { RepositoryTask, RepositoryTaskDraft, RepositoryTaskImage } from '@inlark/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRepositoryCache, useRepositoryServices } from './runtime'
import { repositoryError } from './presentation'

export function useRepositoryTasks(repositoryId: string) {
  const services = useRepositoryServices().tasks
  const cache = useRepositoryCache()
  const [tasks, setTasks] = useState<RepositoryTask[] | undefined>(() =>
    cache.peek(repositoryId, 'tasks'),
  )
  const [error, setError] = useState('')
  const [listError, setListError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef(true)
  const pending = useRef(false)
  const refreshing = useRef(false)
  const running = useRef(tasks?.some((task) => task.state === 'running') ?? false)
  const sequence = useRef(0)
  const refresh = useCallback(async () => {
    if (refreshing.current) return
    refreshing.current = true
    const request = ++sequence.current
    try {
      const next = await services.list(repositoryId)
      if (active.current && request === sequence.current) {
        setTasks(next)
        running.current = next.some((task) => task.state === 'running')
        setListError('')
      }
    } catch (cause) {
      if (active.current && request === sequence.current)
        setListError(repositoryError(cause, 'Could not load Codex tasks. Try again.'))
    } finally {
      refreshing.current = false
    }
  }, [repositoryId, services])
  useEffect(() => {
    active.current = true
    void refresh()
    let nextIdlePoll = Date.now() + 10000
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden' || pending.current) return
      if (running.current || Date.now() >= nextIdlePoll) {
        nextIdlePoll = Date.now() + 10000
        void refresh()
      }
    }, 1000)
    return () => {
      active.current = false
      sequence.current++
      window.clearInterval(timer)
    }
  }, [refresh])
  async function perform(operation: () => Promise<unknown>) {
    if (pending.current) return false
    pending.current = true
    setBusy(true)
    setError('')
    sequence.current++
    try {
      await operation()
      await refresh()
      return true
    } catch (cause) {
      if (active.current) setError(repositoryError(cause, 'Could not update this task. Try again.'))
      return false
    } finally {
      pending.current = false
      if (active.current) setBusy(false)
    }
  }
  return {
    tasks,
    error: error || listError,
    busy,
    refresh,
    running: tasks?.some((task) => task.state === 'running') ?? false,
    create: async (draft: RepositoryTaskDraft) => {
      let created: RepositoryTask | undefined
      const ok = await perform(async () => {
        created = await services.create(repositoryId, draft)
      })
      return ok ? created : undefined
    },
    reply: (id: string, message: string, images: RepositoryTaskImage[] = []) =>
      perform(() => services.reply(repositoryId, id, message, images)),
    start: (id: string, images: RepositoryTaskImage[] = []) =>
      perform(() => services.start(repositoryId, id, images)),
  }
}
