import { openDB, type DBSchema } from 'idb'
import type { WorkspaceTask } from './model'

export interface TaskStorage {
  list(): Promise<WorkspaceTask[]>
  change(update: (tasks: WorkspaceTask[]) => WorkspaceTask[]): Promise<WorkspaceTask[]>
}
interface TaskDatabase extends DBSchema {
  workspace: { key: string; value: WorkspaceTask[] }
}
export function createTaskStorage(name = 'inlark-workspace-tasks'): TaskStorage {
  // Tasks are durable user data, separate from evictable mail/report caches and account sign-out.
  const database = openDB<TaskDatabase>(name, 1, {
    upgrade(db) {
      db.createObjectStore('workspace')
    },
  })
  return {
    list: async () => (await database).get('workspace', 'tasks').then((tasks) => tasks ?? []),
    change: async (update) => {
      const transaction = (await database).transaction('workspace', 'readwrite')
      try {
        const next = update((await transaction.store.get('tasks')) ?? [])
        await transaction.store.put(next, 'tasks')
        await transaction.done
        return next
      } catch (cause) {
        try {
          transaction.abort()
        } catch {
          /* Already aborted. */
        }
        await transaction.done.catch(() => undefined)
        throw cause
      }
    },
  }
}
