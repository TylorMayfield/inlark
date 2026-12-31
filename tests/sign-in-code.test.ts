import { describe, expect, it } from 'vitest'
import {
  isRecentSignInCode,
  signInCode,
} from '../apps/desktop/src/renderer/src/native-mail/answers/sign-in-code'

describe('sign-in codes in native mail', () => {
  it.each([
    ['Your sign-in code', 'Your sign-in code is 482 913. It expires in 10 minutes.', '482913'],
    ['Verify your email', 'Your verification code:\nAB12-CD34', 'AB12CD34'],
    ['482913 is your verification code', undefined, '482913'],
    ['Log in to Example', 'Enter this code: 0042', '0042'],
  ])('reads the code from “%s”', (subject, textBody, code) => {
    expect(signInCode({ subject, textBody })).toBe(code)
  })

  it('reads a code that is only in the HTML', () => {
    expect(
      signInCode({
        subject: 'Your security code',
        htmlBody: '<p>Your security code is:</p><h1>731904</h1>',
      }),
    ).toBe('731904')
  })

  it.each([
    ['Your order has shipped', 'Your code is 482913'],
    ['Re: security code', 'Your code is 482913'],
    ['Your discount code', 'Use discount code 482913 at checkout'],
    ['Verify your email', 'Verify your email: https://example.test/verify?token=abc'],
    ['Your verification code', undefined],
  ])('finds nothing to copy in “%s”', (subject, textBody) => {
    expect(signInCode({ subject, textBody })).toBeUndefined()
  })

  it('treats a code as current for an hour', () => {
    const now = Date.parse('2026-12-31T12:00:00Z')
    expect(isRecentSignInCode({ receivedAt: '2026-12-31T11:30:00Z' }, now)).toBe(true)
    expect(isRecentSignInCode({ receivedAt: '2026-12-31T10:30:00Z' }, now)).toBe(false)
    expect(isRecentSignInCode({ receivedAt: null }, now)).toBe(false)
  })
})
