import { Calendar, List, Mail, Terminal, UserRound, type IconComponent } from '@inlark/ui/icons'
import type { MailPanel } from './navigation-state'

export type WorkspaceModule = 'mail' | 'tasks' | 'code' | 'calendar' | 'contacts'

/** Module discovery lives here; each module supplies its own contextual navigation. */
export const workspaceModules: {
  id: WorkspaceModule
  label: string
  icon: IconComponent
  requiresGmail?: boolean
}[] = [
  { id: 'mail', label: 'Mail', icon: Mail },
  { id: 'tasks', label: 'Tasks', icon: List },
  { id: 'code', label: 'Code', icon: Terminal },
  { id: 'calendar', label: 'Calendar', icon: Calendar },
  { id: 'contacts', label: 'Contacts', icon: UserRound },
]

export function activeWorkspaceModule(
  panel: MailPanel | null,
  calendarOpen: boolean,
): WorkspaceModule {
  if (calendarOpen) return 'calendar'
  if (panel === 'tasks') return 'tasks'
  if (panel === 'code' || panel === 'code-projects' || panel === 'qa' || panel === 'revenue')
    return 'code'
  if (panel === 'contacts') return 'contacts'
  return 'mail'
}
