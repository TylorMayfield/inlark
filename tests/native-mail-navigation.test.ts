import { describe, expect, it } from 'vitest'
import { activeWorkspaceModule } from '../apps/desktop/src/renderer/src/native-mail/navigation/workspace-modules'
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
  it('switches to code without losing the mail location or leaving a reader open', () => {
    const state = mailNavigation(
      { ...home, landing: 'mail', folder: 'archive', page: 2, selected: 'old' },
      { type: 'panel', panel: 'code' },
    )
    expect(state).toEqual({
      ...home,
      landing: 'mail',
      folder: 'archive',
      page: 2,
      selected: '',
      panel: 'code',
    })
    expect(activeWorkspaceModule(state.panel, false)).toBe('code')
    const returned = mailNavigation(state, { type: 'close-panel' })
    expect(returned.folder).toBe('archive')
    expect(returned.page).toBe(2)
    expect(activeWorkspaceModule(returned.panel, false)).toBe('mail')
  })

  it('keeps the code module when changing accounts and resets account-scoped mail state', () => {
    const state = mailNavigation(
      { ...home, panel: 'code', selected: 'old', page: 2 },
      { type: 'account', id: 'work', codeAvailable: true },
    )
    expect(state).toEqual({
      accountId: 'work',
      folder: '',
      page: 0,
      selected: '',
      landing: 'mail',
      panel: 'code',
    })
  })

  it('returns to mail when changing from Code to an account without project support', () => {
    const state = mailNavigation(
      { ...home, panel: 'code' },
      { type: 'account', id: 'jmap', codeAvailable: false },
    )
    expect(state.panel).toBeNull()
    expect(activeWorkspaceModule(state.panel, false)).toBe('mail')
  })

  it('derives one module from the active content, including calendar overlay and mail panels', () => {
    expect(activeWorkspaceModule('code', true)).toBe('calendar')
    expect(activeWorkspaceModule('code-projects', false)).toBe('code')
    expect(activeWorkspaceModule('contacts', false)).toBe('contacts')
    for (const panel of ['projects', 'drafts', 'scheduled', 'follow-ups', null] as const)
      expect(activeWorkspaceModule(panel, false)).toBe('mail')
  })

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
  it('keeps global Tasks available when changing accounts and preserves the mail location', () => {
    const state = mailNavigation({ ...home, folder: 'archive' }, { type: 'panel', panel: 'tasks' })
    expect(activeWorkspaceModule(state.panel, false)).toBe('tasks')
    expect(state.folder).toBe('archive')
    const switched = mailNavigation(state, { type: 'account', id: 'jmap', codeAvailable: false })
    expect(switched.panel).toBe('tasks')
    expect(activeWorkspaceModule(switched.panel, true)).toBe('calendar')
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
