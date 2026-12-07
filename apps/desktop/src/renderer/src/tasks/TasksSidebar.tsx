import { Check, List, RefreshCw, Terminal } from '@inlark/ui/icons'
import { SidebarItem } from '../native-mail/navigation/WorkspaceSidebar'
import { taskFilters, type TaskFilter, type WorkspaceTask } from './model'

export function TasksSidebar({
  tasks,
  filter,
  select,
  disabled,
}: {
  tasks: WorkspaceTask[]
  filter: TaskFilter
  select: (filter: TaskFilter) => void
  disabled: boolean
}) {
  const icons = { all: List, codex: Terminal, repeating: RefreshCw, completed: Check }
  return (
    <nav aria-label="Task views" className="grid content-start gap-0.5">
      {taskFilters.map(({ id, label }) => {
        const Icon = icons[id]
        const count = tasks.filter((task) =>
          id === 'completed'
            ? !!task.completedAt
            : !task.completedAt &&
              (id === 'all' || (id === 'codex' ? !!task.handoff : task.repeat !== 'none')),
        ).length
        return (
          <SidebarItem
            key={id}
            disabled={disabled}
            aria-current={filter === id ? 'page' : undefined}
            onClick={() => select(id)}
          >
            <Icon size={16} strokeWidth={1.65} aria-hidden />
            <span className="flex-1">{label}</span>
            {count > 0 && <span className="text-[10px] tabular-nums text-muted">{count}</span>}
          </SidebarItem>
        )
      })}
    </nav>
  )
}
