import { describe, expect, it } from 'vitest'
import {
  contextWebLink,
  conversationContextTargets,
} from '../apps/desktop/src/renderer/src/context-menu-actions'

const rows = [
  { key: 'personal/1', accountId: 'personal', id: '1' },
  { key: 'work/1', accountId: 'work', id: '1' },
  { key: 'personal/2', accountId: 'personal', id: '2' },
]

describe('context menu action scope', () => {
  it('acts on the clicked row even when another row is selected', () => {
    const selection = new Set(['work/1'])
    expect(conversationContextTargets(rows[0], rows, selection, false)).toEqual([
      { accountId: 'personal', threadId: '1' },
    ])
    expect([...selection]).toEqual(['work/1'])
  })
  it('applies an action to the selection when right-clicking a selected row, retaining account identity', () => {
    expect(
      conversationContextTargets(rows[0], rows, new Set(['personal/1', 'work/1']), false),
    ).toEqual([
      { accountId: 'personal', threadId: '1' },
      { accountId: 'work', threadId: '1' },
    ])
  })
  it('keeps the all-matching scope rather than silently limiting it to loaded rows', () => {
    expect(conversationContextTargets(rows[0], rows, new Set(), true)).toBeUndefined()
  })
})

describe('mail link context actions', () => {
  it('uses the full destination, including query parameters and fragments', () => {
    expect(contextWebLink('https://example.test/path?token=sample#anchor')).toBe(
      'https://example.test/path?token=sample#anchor',
    )
  })
  it.each([
    'javascript:alert(1)',
    'data:text/html,test',
    'file:///tmp/mail',
    'blob:http://localhost/id',
    '#mail-link-1',
    '/relative',
    'https://user:secret@example.test',
    'not a link',
    '',
  ])('does not offer external navigation for %s', (value) => {
    expect(contextWebLink(value)).toBeNull()
  })
})
