import { useSyncExternalStore } from 'react'

export type Upload = {
  name: string
  /** From 0 to 1. */
  done: number
  /** The file's name in the notes, once it is there. */
  file?: string
  problem?: string
  stop: () => void
  /** Resolves to the file's name, or nothing when it couldn't be added. */
  finished: Promise<string | undefined>
}

/** Files on their way into a page. The page itself only knows them by number until they arrive. */
const uploads = new Map<string, Upload>()
const listeners = new Set<() => void>()
let last = 0

export function startUpload(
  name: string,
  work: (progress: (done: number) => void, signal: AbortSignal) => Promise<string>,
  problem: (cause: unknown) => string,
) {
  // The time keeps numbers in copied text from meaning another file later.
  const id = `${Date.now().toString(36)}-${++last}`
  const control = new AbortController()
  const set = (change: Partial<Upload>) => {
    uploads.set(id, { ...uploads.get(id)!, ...change })
    for (const listener of listeners) listener()
  }
  const finished = Promise.resolve()
    .then(() => work((done) => set({ done }), control.signal))
    .then(
      (file) => {
        set({ file, done: 1 })
        return file
      },
      (cause: unknown) => {
        set({ problem: problem(cause) })
        return undefined
      },
    )
  uploads.set(id, { name, done: 0, finished, stop: () => control.abort() })
  return id
}

export const uploadOf = (id: string) => uploads.get(id)

export function useUpload(id: string | null) {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => (id ? uploads.get(id) : undefined),
  )
}
