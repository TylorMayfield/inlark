import { describe, expect, it, vi } from 'vitest'
import type { SpotifyState } from '../apps/desktop/src/renderer/src/spotify/contracts'
import { expected, nextLook, trackLink } from '../apps/desktop/src/renderer/src/spotify/model'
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
})
