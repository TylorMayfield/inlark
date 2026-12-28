import { IconButton } from '@inlark/ui'
import { PanelLeftClose, PanelLeftOpen } from '@inlark/ui/icons'
import { workspaceModules, type WorkspaceModule } from './workspace-modules'
import appIcon from '../../../../../resources/icon-mark.svg?no-inline'

export function ModuleRail({
  active,
  disabled,
  pinned,
  select,
  toggle,
}: {
  active: WorkspaceModule
  disabled: boolean
  pinned: boolean
  select: (module: WorkspaceModule) => void
  toggle: () => void
}) {
  return (
    <div className="flex w-12 shrink-0 flex-col items-center border-r border-border-strong/50 px-1 pb-2">
      <div className="flex h-11 shrink-0 items-center justify-center">
        <img src={appIcon} alt="inlark" className="size-5 light:brightness-0" />
      </div>
      <nav
        aria-label="Workspace modules"
        className="flex min-h-0 w-full flex-1 flex-col gap-1 overflow-y-auto py-2"
      >
        {workspaceModules.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            title={label}
            aria-label={label}
            aria-current={active === id ? 'page' : undefined}
            disabled={disabled}
            onClick={() => select(id)}
            className="flex min-h-12 shrink-0 flex-col items-center justify-center gap-1 rounded-md text-muted transition-colors hover:bg-hover hover:text-strong focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 aria-[current=page]:bg-selected aria-[current=page]:text-strong motion-reduce:transition-none"
          >
            <Icon size={18} strokeWidth={1.6} aria-hidden />
            <span className="text-[9px] font-medium">{label}</span>
          </button>
        ))}
      </nav>
      <IconButton
        label={pinned ? 'Hide sidebar' : 'Keep sidebar open'}
        className="top-bar-button"
        onClick={toggle}
      >
        {pinned ? (
          <PanelLeftClose size={16} aria-hidden />
        ) : (
          <PanelLeftOpen size={16} aria-hidden />
        )}
      </IconButton>
    </div>
  )
}
