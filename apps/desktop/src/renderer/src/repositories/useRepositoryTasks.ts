import type { RepositoryTask, RepositoryTaskDraft, RepositoryTaskImage } from '@inlark/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRepositoryServices } from './runtime'
import { repositoryError } from './presentation'

export function useRepositoryTasks(repositoryId: string) {
  const services = useRepositoryServices().tasks
  const [tasks, setTasks] = useState<RepositoryTask[]>()
  const [error, setError] = useState('')
  const [listError, setListError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef(true)
  const pending = useRef(false)
  const sequence = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++sequence.current
    try {
      const next = await services.list(repositoryId)
      if (active.current && request === sequence.current) {
        setTasks(next)
        setListError('')
      }
    } catch (cause) {
      if (active.current && request === sequence.current)
        setListError(repositoryError(cause, 'Could not load Codex tasks. Try again.'))
    }
  }, [repositoryId, services])
  useEffect(() => {
    active.current = true
    void refresh()
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void refresh()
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
