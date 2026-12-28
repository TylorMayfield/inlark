import { Calendar, Mail, UserRound, type IconComponent } from '@inlark/ui/icons'
import type { MailPanel } from './navigation-state'

export type WorkspaceModule = 'mail' | 'calendar' | 'contacts'

/** Module discovery lives here; each module supplies its own contextual navigation. */
export const workspaceModules: {
  id: WorkspaceModule
  label: string
  icon: IconComponent
}[] = [
  { id: 'mail', label: 'Mail', icon: Mail },
  { id: 'calendar', label: 'Calendar', icon: Calendar },
  { id: 'contacts', label: 'Contacts', icon: UserRound },
]

export function activeWorkspaceModule(
  panel: MailPanel | null,
  calendarOpen: boolean,
): WorkspaceModule {
  if (calendarOpen) return 'calendar'
  if (panel === 'contacts') return 'contacts'
  return 'mail'
}
