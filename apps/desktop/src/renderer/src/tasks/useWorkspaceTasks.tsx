import { invoke } from '@tauri-apps/api/core'
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useRepositoryServices } from '../repositories/runtime'
import { WorkspaceTasksController, type TaskSnapshot } from './controller'
import { createTaskStorage } from './storage'

type WorkspaceTasks = TaskSnapshot & { controller: WorkspaceTasksController }
const TasksContext = createContext<WorkspaceTasks | null>(null)
export function WorkspaceTasksProvider({
  children,
  controller: supplied,
}: {
  children: ReactNode
  controller?: WorkspaceTasksController
}) {
  const repositories = useRepositoryServices()
  const [controller] = useState(
    () =>
      supplied ??
      new WorkspaceTasksController(
        createTaskStorage(),
        repositories,
        (prompt) =>
          invoke<string>('codex_run', { prompt, emailContext: null, mailboxContext: null }),
        (prompt, includeRevenueCat = false) =>
          invoke<string>('codex_task_run', { prompt, includeRevenuecat: includeRevenueCat }),
      ),
  )
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  useEffect(() => {
    void controller.load().catch(() => undefined)
    const sync = () => {
      if (document.visibilityState !== 'hidden') void controller.reconcile().catch(() => undefined)
    }
    const timer = window.setInterval(sync, 4000)
    window.addEventListener('focus', sync)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', sync)
    }
  }, [controller])
  return (
    <TasksContext.Provider value={{ controller, ...snapshot }}>{children}</TasksContext.Provider>
  )
}
/** For surfaces that can render without Tasks (such as isolated previews). */
export const useOptionalWorkspaceTasks = () => useContext(TasksContext)
export function useWorkspaceTasks(): WorkspaceTasks {
  const tasks = useContext(TasksContext)
  if (!tasks) throw new Error('Tasks require WorkspaceTasksProvider.')
  return tasks
}
