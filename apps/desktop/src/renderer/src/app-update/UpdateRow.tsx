import { RefreshCw } from '@inlark/ui/icons'
import { SidebarItem } from '../native-mail/navigation/WorkspaceSidebar'
import { useAppUpdate } from './runtime'

/** Takes no room until a new version is ready. */
export function UpdateRow({ disabled }: { disabled: boolean }) {
  const update = useAppUpdate()
  if (!update?.waiting) return null
  const { restarting, problem, restart } = update
  return (
    <div role="status">
      <SidebarItem
        disabled={disabled}
        // Stays readable and keeps the focus while work is being saved.
        aria-disabled={restarting}
        title="Saves your work, then opens the new version"
        className="font-medium text-strong"
        onClick={() => void restart()}
      >
        <RefreshCw
          size={16}
          strokeWidth={1.65}
          className={`text-primary ${restarting ? 'motion-safe:animate-spin' : ''}`}
          aria-hidden
        />
        <span className="flex-1">{restarting ? 'Restarting…' : 'Restart to update'}</span>
      </SidebarItem>
      {problem && <p className="px-2 pb-2 text-[11px] leading-snug text-muted">{problem}</p>}
    </div>
  )
}
