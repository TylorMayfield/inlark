import { PanelLeftClose, PanelLeftOpen, SettingsIcon } from '@inlark/ui/icons'
import type { RefObject } from 'react'
import { workspaceModules, type WorkspaceModule } from './workspace-modules'
import appIcon from '../../../../../resources/icon-mark.svg?no-inline'

export function ModuleRail({
  active,
  gmail,
  disabled,
  collapsed,
  select,
  toggle,
  settings,
  settingsTrigger,
}: {
  active: WorkspaceModule
  gmail: boolean
  disabled: boolean
  collapsed: boolean
  select: (module: WorkspaceModule) => void
  toggle: () => void
  settings: () => void
  settingsTrigger: RefObject<HTMLButtonElement | null>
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
        {workspaceModules
          .filter((module) => !module.requiresGmail || gmail)
          .map(({ id, label, icon: Icon }) => (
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
      {collapsed && (
        <button
          type="button"
          aria-label="Settings"
          ref={settingsTrigger}
          title="Settings"
          disabled={disabled}
          onClick={settings}
          className="mb-1 flex items-center gap-2.5 rounded-md p-2 text-muted hover:bg-hover hover:text-strong focus-visible:outline-2 disabled:opacity-40"
        >
          <SettingsIcon size={16} aria-hidden />
        </button>
      )}
      <button
        type="button"
        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-expanded={!collapsed}
        aria-controls="workspace-context-sidebar"
        onClick={toggle}
        className="rounded-md p-2 text-faint hover:bg-hover hover:text-strong focus-visible:outline-2"
      >
        {collapsed ? (
          <PanelLeftOpen size={16} aria-hidden />
        ) : (
          <PanelLeftClose size={16} aria-hidden />
        )}
      </button>
    </div>
  )
}
