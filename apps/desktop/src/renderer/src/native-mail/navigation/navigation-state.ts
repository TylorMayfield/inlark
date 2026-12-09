export type MailPanel =
  | 'scheduled'
  | 'follow-ups'
  | 'projects'
  | 'contacts'
  | 'drafts'
  | 'code'
  | 'qa'
  | 'code-projects'
  | 'revenue'
  | 'app-store'
  | 'tasks'
export type MailNavigationState = {
  accountId: string
  folder: string
  page: number
  selected: string
  landing: 'home' | 'mail'
  panel: MailPanel | null
}
type Update<T> = T | ((current: T) => T)
export type MailNavigationAction =
  | { type: 'folder'; id: string; home?: boolean }
  | { type: 'panel'; panel: MailPanel }
  | { type: 'close-panel' }
  | { type: 'account'; id: string; codeAvailable?: boolean }
  | { type: 'page'; value: Update<number> }
  | { type: 'message'; value: Update<string> }
  | { type: 'message-folder'; id: string }

export const homeIsActive = (state: MailNavigationState) => state.landing === 'home' && !state.panel

/** Only one auxiliary panel can be active; closing it returns to the prior mail landing. */
export function mailNavigation(
  state: MailNavigationState,
  action: MailNavigationAction,
): MailNavigationState {
  switch (action.type) {
    case 'folder':
      return {
        ...state,
        folder: action.id,
        landing: action.home ? 'home' : 'mail',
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
        landing: homeIsActive(state) ? 'home' : 'mail',
        panel:
          state.panel === 'revenue' ||
          state.panel === 'app-store' ||
          state.panel === 'tasks' ||
          (action.codeAvailable &&
            (state.panel === 'code' || state.panel === 'code-projects' || state.panel === 'qa'))
            ? state.panel
            : null,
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
    case 'message-folder':
      // Opening a Home insight keeps Home as the list behind the reader.
      return { ...state, folder: action.id, page: 0 }
  }
}
