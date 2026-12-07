import { useEffect, useReducer } from 'react'
import type { NativeMailProvider, NativeSession } from '../contracts'
import {
  homeIsActive,
  mailNavigation,
  type MailNavigationAction,
  type MailNavigationState,
  type MailPanel,
} from './navigation-state'

function initialNavigation(session: NativeSession): MailNavigationState {
  let landing: 'home' | 'mail' = 'home'
  let savedAccount = ''
  try {
    if (localStorage.getItem('native-mail-view') === 'mail') landing = 'mail'
    savedAccount = localStorage.getItem('native-mail-account') || ''
  } catch {
    // The workspace also works without browser preferences.
  }
  return {
    accountId:
      session.accounts.find((account) => account.id === savedAccount)?.id ??
      session.accounts.find((account) => account.id === session.primaryAccountId)?.id ??
      session.accounts[0]?.id ??
      '',
    folder: '',
    page: 0,
    selected: '',
    landing,
    panel: null,
  }
}

export function useMailNavigation(
  session: NativeSession,
  defaultProvider: NativeMailProvider = 'jmap',
) {
  const [state, dispatch] = useReducer(mailNavigation, session, initialNavigation)
  useEffect(() => {
    try {
      localStorage.setItem('native-mail-view', state.landing)
      localStorage.setItem('native-mail-account', state.accountId)
    } catch {
      /* Preferences are optional. */
    }
  }, [state.landing, state.accountId])
  useEffect(() => {
    if (!session.accounts.some((account) => account.id === state.accountId))
      dispatch({ type: 'account', id: session.primaryAccountId })
  }, [session, state.accountId])
  return {
    state,
    homeActive: homeIsActive(state),
    openFolder: (id: string, home = false) => dispatch({ type: 'folder', id, home }),
    openPanel: (panel: MailPanel) => dispatch({ type: 'panel', panel }),
    closePanel: () => dispatch({ type: 'close-panel' }),
    switchAccount: (id: string) =>
      dispatch({
        type: 'account',
        id,
        codeAvailable:
          (session.accounts.find((account) => account.id === id)?.provider ?? defaultProvider) ===
          'gmail',
      }),
    messageFolder: (id: string) => dispatch({ type: 'message-folder', id }),
    setPage: (value: Extract<MailNavigationAction, { type: 'page' }>['value']) =>
      dispatch({ type: 'page', value }),
    selectMessage: (value: Extract<MailNavigationAction, { type: 'message' }>['value']) =>
      dispatch({ type: 'message', value }),
  }
}
