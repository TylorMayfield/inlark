import { useEffect, useReducer } from 'react'
import type { NativeSession } from '../contracts'
import {
  mailNavigation,
  type MailNavigationAction,
  type MailNavigationState,
  type MailPanel,
} from './navigation-state'

function initialNavigation(session: NativeSession): MailNavigationState {
  let savedAccount = ''
  try {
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
    panel: null,
  }
}

export function useMailNavigation(session: NativeSession) {
  const [state, dispatch] = useReducer(mailNavigation, session, initialNavigation)
  useEffect(() => {
    try {
      localStorage.setItem('native-mail-account', state.accountId)
    } catch {
      /* Preferences are optional. */
    }
  }, [state.accountId])
  useEffect(() => {
    if (!session.accounts.some((account) => account.id === state.accountId))
      dispatch({ type: 'account', id: session.primaryAccountId })
  }, [session, state.accountId])
  return {
    state,
    openFolder: (id: string) => dispatch({ type: 'folder', id }),
    openPanel: (panel: MailPanel) => dispatch({ type: 'panel', panel }),
    closePanel: () => dispatch({ type: 'close-panel' }),
    switchAccount: (id: string) => dispatch({ type: 'account', id }),
    setPage: (value: Extract<MailNavigationAction, { type: 'page' }>['value']) =>
      dispatch({ type: 'page', value }),
    selectMessage: (value: Extract<MailNavigationAction, { type: 'message' }>['value']) =>
      dispatch({ type: 'message', value }),
  }
}
