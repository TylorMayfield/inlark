import { describe, expect, it, vi } from 'vitest'
import type { SpotifyItem, SpotifyState } from '../apps/desktop/src/renderer/src/spotify/contracts'
import {
  expected,
  itemDetail,
  nextLook,
  spotifyProblem,
  trackLink,
} from '../apps/desktop/src/renderer/src/spotify/model'
import { createSpotifyServices } from '../apps/desktop/src/renderer/src/spotify/services'

const track = {
  id: 'spotify:track:abc123',
  name: 'Sample song',
  artist: 'Sample artist',
  album: 'Sample album',
  artwork: null,
  duration: 200,
}
const open = (change: Partial<Extract<SpotifyState, { state: 'open' }>> = {}): SpotifyState => ({
  state: 'open',
  playing: true,
  shuffling: false,
  position: 10,
  track,
  ...change,
})

const item: SpotifyItem = {
  uri: 'spotify:playlist:p1',
  name: 'Sample mix',
  detail: 'Sample person',
  artwork: null,
  context: null,
  released: null,
  minutes: null,
}

describe('Spotify player', () => {
  it('looks again when the song ends, and otherwise only now and then', () => {
    expect(nextLook(open())).toBe(5_000)
    expect(nextLook(open({ position: 198 }))).toBe(2_400)
    expect(nextLook(open({ position: 199.9 }))).toBe(1_000)
    expect(nextLook(open({ position: 198, playing: false }))).toBe(5_000)
    expect(nextLook(open({ track: null }))).toBe(5_000)
    expect(nextLook({ state: 'closed' })).toBe(10_000)
  })

  it('stops looking when only the person can change the answer', () => {
    expect(nextLook({ state: 'denied' })).toBe(false)
    expect(nextLook({ state: 'missing' })).toBe(false)
  })

  it('shows play, pause and shuffle at once but never guesses the next song', () => {
    expect(expected(open(), 'pause')).toEqual(open({ playing: false }))
    expect(expected(open({ playing: false }), 'play')).toEqual(open())
    expect(expected(open(), 'shuffle')).toEqual(open({ shuffling: true }))
    expect(expected(open(), 'next')).toEqual(open())
    expect(expected({ state: 'closed' }, 'start')).toEqual({ state: 'closed' })
  })

  it('links songs and episodes, not files from this computer', () => {
    expect(trackLink(track)).toBe('https://open.spotify.com/track/abc123')
    expect(trackLink({ ...track, id: 'spotify:episode:e1' })).toBe(
      'https://open.spotify.com/episode/e1',
    )
    expect(trackLink({ ...track, id: 'spotify:local:a:b:c:200' })).toBeUndefined()
  })

  it('asks the desktop app for each action', async () => {
    const invoke = vi.fn(async () => ({ state: 'closed' }))
    const services = createSpotifyServices(invoke as never)
    await services.player()
    await services.control('next')
    expect(invoke.mock.calls).toEqual([['spotify_player'], ['spotify_control', { action: 'next' }]])
  })

  it('shows what was picked at once, without opening a player that is closed', () => {
    expect(expected(open({ playing: false }), item)).toMatchObject({
      playing: true,
      position: 0,
      track: { name: 'Sample mix', artist: 'Sample person', duration: 0 },
    })
    expect(expected({ state: 'closed' }, item)).toEqual({ state: 'closed' })
  })

  it('plays a pick within what it was found in', async () => {
    const invoke = vi.fn(async () => ({ state: 'closed' }))
    await createSpotifyServices(invoke as never).play({ ...item, context: 'spotify:album:a1' })
    expect(invoke.mock.calls).toEqual([
      ['spotify_play', { uri: 'spotify:playlist:p1', context: 'spotify:album:a1' }],
    ])
  })

  it('describes episodes by day and length', () => {
    const episode = { ...item, detail: '', released: '2019-03-09', minutes: 31 }
    expect(itemDetail(episode, 'en-US')).toBe('Mar 9, 2019 · 31 min')
    expect(itemDetail({ ...episode, released: '2019', minutes: null }, 'en-US')).toBe('2019')
    expect(itemDetail(item, 'en-US')).toBe('Sample person')
  })

  it('keeps Spotify’s own words for a problem and never shows anything else', () => {
    const problem = { kind: 'signIn', message: 'Connect again.' }
    expect(spotifyProblem(problem)).toEqual(problem)
    expect(spotifyProblem(new TypeError('x is undefined')).message).toMatch(/^Something went wrong/)
  })
})
