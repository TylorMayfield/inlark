import { describe, expect, it } from 'vitest'
import {
  emailMediaWidthQuery,
  stableEmailMedia,
} from '../apps/desktop/src/renderer/src/email-media'

describe('responsive email media conditions', () => {
  it('breaks height-query feedback while retaining width breakpoints', () => {
    const queries: string[] = []
    expect(
      stableEmailMedia('screen and (min-height: 400px) and (max-width: 600px)', (feature) => {
        queries.push(feature)
        return true
      }),
    ).toBe('screen and (min-width:0px) and (max-width: 600px)')
    expect(queries).toEqual(['(min-height: 400px)'])
  })

  it('preserves boolean groups, negation, preferences, and query lists', () => {
    const queries: string[] = []
    expect(
      stableEmailMedia(
        '((height > 400px) or (width < 300px)) and (prefers-color-scheme: dark), not (orientation: landscape)',
        (feature) => {
          queries.push(feature)
          return false
        },
      ),
    ).toBe(
      '((inlark-never) or (width < 300px)) and (prefers-color-scheme: dark), not (inlark-never)',
    )
    expect(queries).toEqual(['(height > 400px)', '(orientation: landscape)'])
  })

  it('keeps calc expressions intact when evaluating height ranges', () => {
    const queries: string[] = []
    expect(
      stableEmailMedia('(300px < height < calc(100vh - 20px))', (feature) => {
        queries.push(feature)
        return true
      }),
    ).toBe('(min-width:0px)')
    expect(queries).toEqual(['(300px < height < calc(100vh - 20px))'])
  })

  it.each([
    ['(orientation: portrait)', '(width <= 800px)'],
    ['(orientation: landscape)', '(width > 800px)'],
    ['(min-aspect-ratio: 3/2)', '(min-width: 1200px)'],
    ['(max-aspect-ratio: 0.5)', '(max-width: 400px)'],
    ['(1/2 < aspect-ratio <= 2/1)', '(400px < width <= 1600px)'],
  ])('evaluates %s using reader width and independent height', (input, expected) => {
    expect(emailMediaWidthQuery(input, 800)).toBe(expected)
  })

  it('leaves height features for the stable parent viewport to evaluate', () => {
    expect(emailMediaWidthQuery('(min-height: 400px)', 800)).toBeNull()
  })
})
