import { Folder, List, Play, UserRound, type IconComponent } from '@inlark/ui/icons'
import { SidebarItem } from '../native-mail/navigation/WorkspaceSidebar'
import type { ZephyrView } from './contracts'
import { toRun } from './model'
import { useMyTests, useZephyr, useZephyrKey } from './runtime'

export const zephyrViews: { id: ZephyrView; label: string; icon: IconComponent }[] = [
  { id: 'mine', label: 'My tests', icon: UserRound },
  { id: 'recent', label: 'Recent runs', icon: Play },
  { id: 'cycles', label: 'Test cycles', icon: List },
  { id: 'library', label: 'All tests', icon: Folder },
]

export function ZephyrNavigation({ disabled, close }: { disabled: boolean; close: () => void }) {
  const zephyr = useZephyr()
  const { ready } = useZephyrKey()
  const waiting = toRun(useMyTests(ready).data?.tests ?? [])
  if (!ready) return null
  return (
    <nav aria-label="Zephyr navigation" className="grid gap-0.5">
      {zephyrViews.map(({ id, label, icon: Icon }) => (
        <SidebarItem
          key={id}
          aria-current={zephyr.view === id ? 'page' : undefined}
          disabled={disabled}
          onClick={() => {
            zephyr.setView(id)
            close()
          }}
        >
          <Icon size={16} strokeWidth={1.65} aria-hidden />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {id === 'mine' && waiting > 0 && (
            <span
              className="rounded-full bg-raised px-1.5 text-[11px] tabular-nums"
              aria-label={`${waiting} to run`}
              title={`${waiting} to run`}
            >
              {waiting}
            </span>
          )}
        </SidebarItem>
      ))}
    </nav>
  )
}
