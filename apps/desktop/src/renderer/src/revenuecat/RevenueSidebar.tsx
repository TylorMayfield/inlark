import { Box, Home, List, RefreshCw, UserRound } from '@inlark/ui/icons'
import { SidebarItem } from '../native-mail/navigation/WorkspaceSidebar'
import { useRevenueCat } from './runtime'
import type { RevenueTab } from './contracts'
import { allRevenueProjects } from './portfolio'
import { RevenueIcon } from './RevenueIcon'

export const revenueTabs = [
  { id: 'overview', label: 'Overview', icon: Home },
  { id: 'apps', label: 'Apps', icon: Box },
  { id: 'products', label: 'Products', icon: List },
  { id: 'customers', label: 'Subscriptions', icon: UserRound },
] as const

export function RevenueSidebar({ disabled }: { disabled: boolean }) {
  const revenue = useRevenueCat()
  return (
    <>
      <nav className="grid gap-0.5" aria-label="Revenue navigation">
        {revenueTabs
          .filter(({ id }) => !revenue.allProjects || id === 'overview')
          .map(({ id, label, icon: Icon }) => (
            <SidebarItem
              key={id}
              aria-current={revenue.tab === id ? 'page' : undefined}
              disabled={disabled}
              onClick={() => revenue.selectTab(id as RevenueTab)}
            >
              <Icon size={16} aria-hidden />
              {label}
            </SidebarItem>
          ))}
      </nav>
      {revenue.connected && (
        <nav className="mt-6 grid gap-0.5" aria-label="RevenueCat projects">
          <div className="flex items-center justify-between px-2 pb-2">
            <h2 className="text-[10px] font-medium text-faint">
              Projects
              {revenue.projects.items.length > 0 && (
                <span className="ml-1.5">
                  {revenue.projects.items.length}
                  {revenue.projects.next ? '+' : ''}
                </span>
              )}
            </h2>
            <button
              type="button"
              title="Refresh RevenueCat projects"
              aria-label="Refresh RevenueCat projects"
              disabled={disabled || revenue.projects.busy}
              onClick={revenue.refreshProjects}
              className="rounded p-1 text-faint hover:bg-hover hover:text-strong focus-visible:outline-2 disabled:opacity-40"
            >
              <RefreshCw size={12} aria-hidden />
            </button>
          </div>
          <SidebarItem
            aria-current={revenue.allProjects ? 'page' : undefined}
            disabled={disabled}
            onClick={() => revenue.selectProject(allRevenueProjects)}
          >
            <RevenueIcon size={16} aria-hidden />
            <span>All projects</span>
          </SidebarItem>
          {revenue.projects.items.map((project) => (
            <SidebarItem
              key={project.id}
              title={project.name}
              disabled={disabled}
              aria-current={revenue.project?.id === project.id ? 'page' : undefined}
              onClick={() => revenue.selectProject(project.id)}
            >
              <span
                className="flex size-5 shrink-0 items-center justify-center rounded border border-border-strong bg-raised text-[10px] text-muted"
                aria-hidden
              >
                {project.name.slice(0, 1)}
              </span>
              <span className="truncate">{project.name}</span>
            </SidebarItem>
          ))}
          {revenue.projects.next && (
            <SidebarItem
              disabled={revenue.projects.busy || disabled}
              onClick={() => void revenue.projects.more()}
            >
              {revenue.projects.busy ? 'Loading…' : 'More projects'}
            </SidebarItem>
          )}
        </nav>
      )}
    </>
  )
}
