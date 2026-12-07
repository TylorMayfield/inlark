import { describe, expect, it } from 'vitest'
import type { RepositoryScreen } from '@inlark/core'
import {
  availableScreenFilters,
  filterScreens,
  screenDevice,
  screenOrientation,
} from '../apps/desktop/src/renderer/src/repositories/testing/screen-filters'

const capture = (patch: Partial<RepositoryScreen>): RepositoryScreen => ({
  id: 'home',
  title: 'Home',
  route: '/',
  file: '.inlark/screens/home.png',
  width: 1170,
  height: 2532,
  theme: 'dark',
  capturedAt: '2026-12-06T00:00:00Z',
  features: [],
  ...patch,
})
const screens = [
  capture({ id: 'phone', deviceType: 'phone' }),
  capture({ id: 'ipad-portrait', deviceType: 'ipad', width: 2048, height: 2732 }),
  capture({ id: 'ipad-landscape', deviceType: 'ipad', width: 2732, height: 2048, theme: 'light' }),
  capture({ id: 'legacy' }),
]
const all = { device: 'all', orientation: 'all', theme: 'all', query: '' }

describe('screen capture devices and orientations', () => {
  it('keeps old manifests usable without guessing a device from image dimensions', () => {
    expect(screenDevice(screens[3])).toBe('unspecified')
    expect(screenDevice(capture({ deviceType: null }))).toBe('unspecified')
    expect(filterScreens(screens, all)).toHaveLength(4)
    expect(filterScreens(screens, { ...all, device: 'phone' }).map((s) => s.id)).toEqual(['phone'])
  })
  it('offers only captured orientations for the chosen device, including orientation locks', () => {
    expect(availableScreenFilters(screens, 'phone')).toEqual({
      devices: ['phone', 'ipad', 'unspecified'],
      orientations: ['portrait'],
    })
    expect(availableScreenFilters(screens, 'ipad').orientations).toEqual(['portrait', 'landscape'])
    expect(screenOrientation(capture({ width: 900, height: 900 }))).toBe('square')
  })
  it('combines iPad, rotation, theme and search without borrowing phone captures', () => {
    expect(
      filterScreens(screens, {
        device: 'ipad',
        orientation: 'landscape',
        theme: 'light',
        query: ' Home ',
      }).map((s) => s.id),
    ).toEqual(['ipad-landscape'])
    expect(filterScreens(screens, { ...all, query: 'iPad Landscape' }).map((s) => s.id)).toEqual([
      'ipad-landscape',
    ])
    expect(filterScreens(screens, { ...all, device: 'phone', orientation: 'landscape' })).toEqual(
      [],
    )
  })
})
