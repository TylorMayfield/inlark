import { Calendar, Mail, Ticket, UserRound, type IconComponent } from '@inlark/ui/icons'
import type { MailPanel } from './navigation-state'

export type WorkspaceModule = 'mail' | 'calendar' | 'contacts' | 'jira'

/** Module discovery lives here; each module supplies its own contextual navigation. */
export const workspaceModules: {
  id: WorkspaceModule
  label: string
  icon: IconComponent
}[] = [
  { id: 'mail', label: 'Mail', icon: Mail },
  { id: 'calendar', label: 'Calendar', icon: Calendar },
  { id: 'contacts', label: 'Contacts', icon: UserRound },
  { id: 'jira', label: 'Jira', icon: Ticket },
]

export function activeWorkspaceModule(
  panel: MailPanel | null,
  calendarOpen: boolean,
): WorkspaceModule {
  if (calendarOpen) return 'calendar'
  if (panel === 'contacts' || panel === 'jira') return panel
  return 'mail'
}
