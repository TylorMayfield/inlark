import { describe, expect, it } from 'vitest'
import { activeWorkspaceModule } from '../apps/desktop/src/renderer/src/native-mail/navigation/workspace-modules'
import {
  mailNavigation,
  type MailNavigationState,
} from '../apps/desktop/src/renderer/src/native-mail/navigation/navigation-state'

const inbox: MailNavigationState = {
  accountId: 'personal',
  folder: 'inbox',
  page: 0,
  selected: '',
  panel: null,
}

describe('native mail navigation', () => {
  it('switches to Contacts without losing the mail location or leaving a reader open', () => {
    const state = mailNavigation(
      { ...inbox, folder: 'archive', page: 2, selected: 'old' },
      { type: 'panel', panel: 'contacts' },
    )
    expect(state).toEqual({
      ...inbox,
      folder: 'archive',
      page: 2,
      selected: '',
      panel: 'contacts',
    })
    expect(activeWorkspaceModule(state.panel, false)).toBe('contacts')
    const returned = mailNavigation(state, { type: 'close-panel' })
    expect(returned.folder).toBe('archive')
    expect(returned.page).toBe(2)
    expect(activeWorkspaceModule(returned.panel, false)).toBe('mail')
  })

  it('returns to mail when changing accounts and resets account-scoped mail state', () => {
    const state = mailNavigation(
      { ...inbox, panel: 'projects', selected: 'old', page: 2 },
      { type: 'account', id: 'work' },
    )
    expect(state).toEqual({
      accountId: 'work',
      folder: '',
      page: 0,
      selected: '',
      panel: null,
    })
  })

  it('derives one module from the active content, including calendar overlay and mail panels', () => {
    expect(activeWorkspaceModule('contacts', true)).toBe('calendar')
    expect(activeWorkspaceModule('contacts', false)).toBe('contacts')
    expect(activeWorkspaceModule('notes', false)).toBe('notes')
    expect(activeWorkspaceModule('jira', false)).toBe('jira')
    expect(activeWorkspaceModule('zephyr', false)).toBe('zephyr')
    expect(activeWorkspaceModule('raindrop', false)).toBe('raindrop')
    for (const panel of ['projects', 'drafts', 'scheduled', 'follow-ups', null] as const)
      expect(activeWorkspaceModule(panel, false)).toBe('mail')
  })

  it('switches panels without stacking screens or losing the mailbox', () => {
    let state = mailNavigation(inbox, { type: 'message', value: 'first' })
    state = mailNavigation(state, { type: 'panel', panel: 'contacts' })
    expect(state.selected).toBe('')
    state = mailNavigation(state, { type: 'panel', panel: 'scheduled' })
    expect(state.panel).toBe('scheduled')
    state = mailNavigation(state, { type: 'close-panel' })
    expect(state.folder).toBe('inbox')
  })
  it('starts a new mailbox at its first page with no previous reader or panel', () => {
    const state = mailNavigation(
      { ...inbox, page: 3, selected: 'old', panel: 'drafts' },
      { type: 'folder', id: 'archive' },
    )
    expect(state).toEqual({ ...inbox, folder: 'archive' })
  })

  it('protects a newer reader from an older removal', () => {
    let state = mailNavigation(inbox, { type: 'message', value: 'newer' })
    state = mailNavigation(state, {
      type: 'message',
      value: (current) => (current === 'older' ? '' : current),
    })
    expect(state.selected).toBe('newer')
  })
})
