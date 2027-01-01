export type MailPanel =
  | 'scheduled'
  | 'follow-ups'
  | 'projects'
  | 'contacts'
  | 'drafts'
  | 'catch-up'
  | 'notes'
  | 'raindrop'
  | 'jira'
  | 'zephyr'
export type MailNavigationState = {
  accountId: string
  folder: string
  page: number
  selected: string
  panel: MailPanel | null
}
type Update<T> = T | ((current: T) => T)
export type MailNavigationAction =
  | { type: 'folder'; id: string }
  | { type: 'panel'; panel: MailPanel }
  | { type: 'close-panel' }
  | { type: 'account'; id: string }
  | { type: 'page'; value: Update<number> }
  | { type: 'message'; value: Update<string> }

/** Only one auxiliary panel can be active; closing it returns to the prior mailbox. */
export function mailNavigation(
  state: MailNavigationState,
  action: MailNavigationAction,
): MailNavigationState {
  switch (action.type) {
    case 'folder':
      return {
        ...state,
        folder: action.id,
        panel: null,
        selected: '',
        page: 0,
      }
    case 'panel':
      return { ...state, panel: action.panel, selected: '' }
    case 'close-panel':
      return { ...state, panel: null }
    case 'account':
      return {
        accountId: action.id,
        folder: '',
        page: 0,
        selected: '',
        panel: null,
      }
    case 'page':
      return {
        ...state,
        page: Math.max(
          0,
          typeof action.value === 'function' ? action.value(state.page) : action.value,
        ),
      }
    case 'message':
      return {
        ...state,
        selected: typeof action.value === 'function' ? action.value(state.selected) : action.value,
      }
  }
}
