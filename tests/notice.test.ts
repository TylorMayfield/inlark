import { createElement } from '../apps/desktop/node_modules/react'
import { renderToStaticMarkup } from '../apps/desktop/node_modules/react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { friendlyError } from '../packages/core/src/mail'
import { splitNotice } from '../packages/ui/src/lib/notice-text'
import { Notice } from '../packages/ui/src/components/notice'
import { MailProblem } from '../apps/desktop/src/renderer/src/MailActivityStatus'
import { MailActivity } from '../apps/desktop/src/renderer/src/mail-activity'

describe('splitNotice', () => {
  it('separates what happened from what to do', () => {
    expect(splitNotice('Could not save your draft. Try again.')).toEqual({
      title: 'Could not save your draft.',
      detail: 'Try again.',
    })
    expect(splitNotice('Couldn’t open “Notes.” Try again.').detail).toBe('Try again.')
  })
  it('keeps a single sentence, and addresses, whole', () => {
    expect(splitNotice('Check mail.example.com for details.')).toEqual({
      title: 'Check mail.example.com for details.',
    })
  })
})

describe('friendlyError', () => {
  it('keeps the reason a desktop command gives as plain text', () => {
    expect(friendlyError('Gmail could not open that folder.')).toBe(
      'Gmail could not open that folder.',
    )
    expect(friendlyError(new Error('Choose a future date.'))).toBe('Choose a future date.')
  })
  it('keeps a remote reason without its wrapper', () => {
    expect(
      friendlyError(new Error("Error invoking remote method 'mail:send': ProviderError: Denied.")),
    ).toBe('Denied.')
  })
  it.each([
    new TypeError("undefined is not an object (evaluating 'a.b')"),
    new Error("Error invoking remote method 'mail:send': TypeError: x is not a function"),
    'invalid args `accountId` for command `gmail_list`: missing field',
    'command gmail_list not found',
    '',
    undefined,
    'x'.repeat(601),
  ])('replaces developer text with the fallback: %s', (error) => {
    expect(friendlyError(error, 'Could not load mail.')).toBe('Could not load mail.')
  })
})

describe('Notice', () => {
  it('announces errors at once and quieter notes politely', () => {
    const render = (tone: 'error' | 'warning') =>
      renderToStaticMarkup(createElement(Notice, { tone }, 'Offline. Try again.'))
    expect(render('error')).toContain('role="alert"')
    expect(render('warning')).toContain('role="status"')
  })
})

describe('MailProblem', () => {
  const render = (activity: MailActivity, problem?: string) =>
    renderToStaticMarkup(
      createElement(MailProblem, {
        activity,
        accountId: 'one',
        problem,
        dismissProblem: vi.fn(),
        refresh: vi.fn(),
      }),
    )
  it('spells out a failed change, its reason and the messages it affects', () => {
    const activity = new MailActivity()
    const id = activity.start({ accountId: 'one', text: 'Archiving…' })
    expect(render(activity)).toBe('')
    activity.finish(id, {
      state: 'error',
      text: 'Couldn’t archive 4 messages.',
      detail: 'Gmail is unavailable.',
      affectedSubjects: ['A', 'B', 'C', 'D'],
    })
    const html = render(activity)
    expect(html).toContain('role="alert"')
    expect(html).toContain('Couldn’t archive 4 messages.')
    expect(html).toContain('Gmail is unavailable.')
    expect(html).toContain('A, B, C, and 1 more in Activity')
    activity.dismiss(id)
    expect(render(activity)).toBe('')
  })
})
