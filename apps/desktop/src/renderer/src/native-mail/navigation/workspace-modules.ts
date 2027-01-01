import {
  Bookmark,
  Calendar,
  Mail,
  Notebook,
  TestTube,
  Ticket,
  UserRound,
  type IconComponent,
} from '@inlark/ui/icons'
import type { MailPanel } from './navigation-state'

export type WorkspaceModule =
  'mail' | 'calendar' | 'contacts' | 'notes' | 'raindrop' | 'jira' | 'zephyr'

/** Module discovery lives here; each module supplies its own contextual navigation. */
export const workspaceModules: {
  id: WorkspaceModule
  label: string
  icon: IconComponent
}[] = [
  { id: 'mail', label: 'Mail', icon: Mail },
  { id: 'calendar', label: 'Calendar', icon: Calendar },
  { id: 'contacts', label: 'Contacts', icon: UserRound },
  { id: 'notes', label: 'Notes', icon: Notebook },
  { id: 'raindrop', label: 'Raindrop', icon: Bookmark },
  { id: 'jira', label: 'Jira', icon: Ticket },
  { id: 'zephyr', label: 'Zephyr', icon: TestTube },
]

export function activeWorkspaceModule(
  panel: MailPanel | null,
  calendarOpen: boolean,
): WorkspaceModule {
  if (calendarOpen) return 'calendar'
  if (
    panel === 'contacts' ||
    panel === 'notes' ||
    panel === 'raindrop' ||
    panel === 'jira' ||
    panel === 'zephyr'
  )
    return panel
  return 'mail'
}
