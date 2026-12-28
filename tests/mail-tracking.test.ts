import { describe, expect, it } from 'vitest'
import type { NativeMessage } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import {
  followChoices,
  follows,
  noRule,
  parseSender,
  rememberSeen,
  senderSearches,
  topicOf,
  topicPart,
  trackedTopics,
  validTrackingRules,
  visibleTopicRows,
  type TrackedProject,
  type TrackingRules,
} from '../apps/desktop/src/renderer/src/native-mail/tracking/tracking'

const mail = (
  thread: number,
  email: string,
  day: number,
  props: Partial<NativeMessage> = {},
): NativeMessage => ({
  id: `inbox-${thread}`,
  threadId: `gmail-thread:${thread}`,
  subject: `Subject ${thread}`,
  from: [{ email }],
  receivedAt: `2026-12-${String(day).padStart(2, '0')}T12:00:00Z`,
  keywords: { $seen: true },
  hasAttachment: false,
  smartCategory: 'people',
  ...props,
})
const project = (id: string, ...threads: number[]): TrackedProject => ({
  id,
  name: id,
  items: threads.map((thread) => ({ threadKey: String(thread), subject: `Linked ${thread}` })),
})
const rule = (props: Partial<TrackingRules[string]> = {}) => ({ ...noRule, ...props })

describe('who a topic follows', () => {
  it('matches an address exactly and a domain with its subdomains', () => {
    expect(follows(['acme.test'], 'hr@acme.test')).toBe(true)
    expect(follows(['acme.test'], 'hr@mail.acme.test')).toBe(true)
    expect(follows(['acme.test'], 'hr@notacme.test')).toBe(false)
    expect(follows(['hr@acme.test'], 'it@acme.test')).toBe(false)
    expect(follows(['acme.test'], '')).toBe(false)
  })

  it('suggests a person’s organization, but only the address of a service or personal account', () => {
    const service = { smartCategory: 'notifications' as const }
    const choices = followChoices(
      [
        mail(1, 'Dana@Acme.test', 1),
        mail(2, 'acme@payroll.test', 1, service),
        mail(3, 'sam@gmail.com', 1),
        mail(4, 'me@example.test', 1),
        mail(5, 'dana@acme.test', 2),
      ],
      'me@example.test',
    )
    expect(choices).toEqual([
      { address: 'dana@acme.test', domain: 'acme.test', suggested: 'acme.test' },
      { address: 'acme@payroll.test', domain: 'payroll.test', suggested: 'acme@payroll.test' },
      { address: 'sam@gmail.com', domain: undefined, suggested: 'sam@gmail.com' },
    ])
  })

  it('accepts addresses and domains, and nothing that changes a Gmail search', () => {
    expect(parseSender(' @Acme.test ')).toBe('acme.test')
    expect(parseSender('hr+new@acme.co.uk')).toBe('hr+new@acme.co.uk')
    for (const text of ['', 'acme', 'a b.test', 'x.test) OR (y.test', '"acme.test"'])
      expect(parseSender(text)).toBeUndefined()
  })

  it('splits long searches and keeps every sender', () => {
    const senders = Array.from({ length: 40 }, (_, index) => `person${index}@company${index}.test`)
    const searches = senderSearches(senders)
    expect(searches.length).toBeGreaterThan(1)
    for (const search of searches)
      expect(new TextEncoder().encode(search).length).toBeLessThanOrEqual(400)
    for (const sender of senders)
      expect(searches.some((search) => search.includes(sender))).toBe(true)
    expect(senderSearches([])).toEqual([])
  })
})

describe('tracked topics', () => {
  const projects = [project('Job', 1, 9), project('Lease'), project('Untracked', 3)]
  const rules: TrackingRules = {
    Job: rule({ senders: ['acme.test'] }),
    Lease: rule({ senders: ['landlord@homes.test'] }),
  }

  it('gathers links, followed senders, archived mail and saved links once each', () => {
    const topics = trackedTopics(
      projects,
      rules,
      [
        mail(1, 'x@checks.test', 3),
        mail(2, 'hr@acme.test', 5, { keywords: {} }),
        mail(3, 'a@b.test', 6),
      ],
      [mail(2, 'hr@acme.test', 5, { id: 'archive-2' }), mail(4, 'it@acme.test', 4)],
    )
    expect(topics.map(({ name, unread }) => [name, unread])).toEqual([
      ['Job', 1],
      ['Lease', 0],
    ])
    expect(topics[0].rows.map(({ message, place }) => [message.threadId, place])).toEqual([
      ['gmail-thread:2', 'inbox'],
      ['gmail-thread:4', 'elsewhere'],
      ['gmail-thread:1', 'inbox'],
      ['gmail-thread:9', 'linked'],
    ])
  })

  it('prefers a link over a followed sender, and leaves out what was removed', () => {
    const message = mail(5, 'hr@acme.test', 1)
    expect(topicOf(message, [project('Job'), project('Lease', 5)], rules)?.id).toBe('Lease')
    const excluded = { Job: rule({ senders: ['acme.test'], excluded: [message.threadId] }) }
    expect(topicOf(message, [project('Job')], excluded)).toBeUndefined()
    expect(topicOf(message, [project('Job', 5)], excluded)?.id).toBe('Job')
  })

  it('hides trashed mail until it is back in the inbox', () => {
    const trashed = { Job: rule({ trashed: ['gmail-thread:1'] }) }
    const job = [project('Job', 1)]
    const message = mail(1, 'x@checks.test', 3)
    expect(trackedTopics(job, trashed, [], [message])[0].rows).toEqual([])
    expect(trackedTopics(job, trashed, [message], [])[0].rows).toHaveLength(1)
    expect(rememberSeen(trashed, job, [message], [message]).Job.trashed).toEqual([])
    expect(rememberSeen(trashed, job, [message], []).Job.trashed).toEqual(['gmail-thread:1'])
  })

  it('remembers linked mail so it keeps its details after archiving', () => {
    const job = [project('Job', 1)]
    const message = mail(1, 'x@checks.test', 3)
    const seen = rememberSeen({ Job: rule() }, job, [message], [message])
    expect(trackedTopics(job, seen, [], [])[0].rows[0]).toMatchObject({
      place: 'linked',
      message: { subject: 'Subject 1', from: [{ email: 'x@checks.test' }] },
    })
    // Nothing new to save, so nothing is written again.
    expect(rememberSeen(seen, job, [message], [message])).toBe(seen)
  })

  it('counts only rows on screen as visible', () => {
    const topics = trackedTopics(
      [project('Job')],
      rules,
      Array.from({ length: 9 }, (_, index) => mail(index + 1, 'hr@acme.test', index + 1)),
      [],
    )
    const part = topicPart('Job')
    expect(visibleTopicRows(topics, new Set())).toHaveLength(0)
    expect(visibleTopicRows(topics, new Set([part]))).toHaveLength(6)
    expect(visibleTopicRows(topics, new Set([part, `all:${part}`]))).toHaveLength(9)
  })

  it('ignores saved settings it can’t read', () => {
    expect(validTrackingRules(rules)).toBe(true)
    expect(validTrackingRules({ Job: { senders: 'acme.test' } })).toBe(false)
    expect(validTrackingRules([])).toBe(false)
  })
})
