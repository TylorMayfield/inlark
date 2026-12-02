import { describe, expect, it } from 'vitest'
import {
  buildGmailSearch,
  emptyGmailFilters,
  gmailSearchFolder,
} from '../apps/desktop/src/renderer/src/gmail-search'
import type { NativeFolder } from '../apps/desktop/src/renderer/src/jmap-native'

function mailbox(id: string, role: NativeFolder['role']): NativeFolder {
  return { id, name: id, role, parentId: null, sortOrder: 0, totalEmails: 0, unreadEmails: 0 }
}

describe('Gmail search', () => {
  it('passes typed Gmail syntax through, without rewriting terms in quoted text', () => {
    const query = 'from:amazon.com has:attachment newer_than:30d subject:"my order"'
    expect(buildGmailSearch('  ' + query, emptyGmailFilters)).toBe(query)
  })

  it('builds filter-only searches, and keeps OR terms grouped with quick filters', () => {
    const filters = { sender: 'amazon.com', age: '30d', attachment: true } as const
    expect(buildGmailSearch('', filters)).toBe('from:amazon.com newer_than:30d has:attachment')
    expect(buildGmailSearch('invoice OR receipt', filters)).toBe(
      '(invoice OR receipt) from:amazon.com newer_than:30d has:attachment',
    )
  })

  it('rejects malformed filter values, control characters and oversized UTF-8', () => {
    expect(() => buildGmailSearch('', { ...emptyGmailFilters, sender: 'x OR y' })).toThrow(/sender/)
    expect(() => buildGmailSearch('x\r\ny', emptyGmailFilters)).toThrow(/control/)
    expect(() => buildGmailSearch('도'.repeat(134), emptyGmailFilters)).toThrow(/too long/)
  })

  it('uses the unique advertised All Mail role, never its localized display name', () => {
    const folders = [mailbox('inbox', 'inbox'), mailbox('Tous les messages', 'archive')]
    expect(gmailSearchFolder(folders, 'inbox')).toEqual({ id: 'Tous les messages', all: true })
    expect(gmailSearchFolder(folders.slice(0, 1), 'inbox')).toEqual({ id: 'inbox', all: false })
    expect(gmailSearchFolder([...folders, mailbox('duplicate', 'archive')], 'inbox')).toEqual({
      id: 'inbox',
      all: false,
    })
  })
})
