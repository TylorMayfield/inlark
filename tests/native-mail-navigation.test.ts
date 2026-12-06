import { describe, expect, it } from 'vitest'
import {
  homeIsActive,
  mailNavigation,
  type MailNavigationState,
} from '../apps/desktop/src/renderer/src/native-mail/navigation/navigation-state'

const home: MailNavigationState = {
  accountId: 'personal',
  folder: 'inbox',
  page: 0,
  selected: '',
  landing: 'home',
  panel: null,
}

describe('native mail navigation', () => {
  it('switches panels without stacking screens or losing the Home landing', () => {
    let state = mailNavigation(home, { type: 'message', value: 'first' })
    state = mailNavigation(state, { type: 'panel', panel: 'contacts' })
    expect(state.selected).toBe('')
    expect(homeIsActive(state)).toBe(false)
    state = mailNavigation(state, { type: 'panel', panel: 'scheduled' })
    expect(state.panel).toBe('scheduled')
    state = mailNavigation(state, { type: 'close-panel' })
    expect(homeIsActive(state)).toBe(true)
    expect(state.folder).toBe('inbox')
  })

  it('starts a new mailbox at its first page with no previous reader or panel', () => {
    const state = mailNavigation(
      { ...home, page: 3, selected: 'old', panel: 'drafts' },
      { type: 'folder', id: 'archive' },
    )
    expect(state).toEqual({ ...home, folder: 'archive', landing: 'mail' })
  })

  it('resets account-scoped locations and keeps Home only when it was the active landing', () => {
    const state = mailNavigation({ ...home, selected: 'old' }, { type: 'account', id: 'work' })
    expect(state).toEqual({ ...home, accountId: 'work', folder: '' })
    const fromPanel = mailNavigation(
      { ...home, panel: 'projects', page: 2 },
      { type: 'account', id: 'work' },
    )
    expect(fromPanel).toEqual({ ...state, landing: 'mail' })
  })

  it('opens a Home insight without changing its landing and protects a newer reader from an older removal', () => {
    let state = mailNavigation({ ...home, page: 2 }, { type: 'message-folder', id: 'inbox' })
    state = mailNavigation(state, { type: 'message', value: 'newer' })
    state = mailNavigation(state, {
      type: 'message',
      value: (current) => (current === 'older' ? '' : current),
    })
    expect(state.selected).toBe('newer')
    expect(state.page).toBe(0)
    expect(homeIsActive(state)).toBe(true)
  })
})
