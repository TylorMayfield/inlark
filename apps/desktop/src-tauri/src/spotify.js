// Run by osascript. Prints the player as JSON after doing what it was asked.
ObjC.import('AppKit')

const bundle = 'com.spotify.client'

function track(spotify) {
  try {
    const current = spotify.currentTrack
    const name = current.name()
    if (!name) return null
    const artwork = current.artworkUrl()
    return {
      id: current.id() || '',
      name,
      // Podcasts have no artist, only the show.
      artist: current.artist() || '',
      album: current.album() || '',
      artwork: /^https:\/\//.test(artwork || '') ? artwork : null,
      // Spotify's dictionary says seconds, but it answers in milliseconds.
      duration: (current.duration() || 0) / 1000,
    }
  } catch (error) {
    if (error.errorNumber === -1743) throw error
    return null
  }
}

/** Opens Spotify in the background if it isn't running. */
function ready(spotify) {
  if (!spotify.running()) spotify.launch()
  // It takes a moment before a newly opened Spotify answers.
  for (let tries = 0; ; tries++) {
    try {
      spotify.playerState()
      break
    } catch (error) {
      if (error.errorNumber === -1743 || tries >= 40) throw error
      delay(0.25)
    }
  }
}

/** Plays one song, episode, album, playlist or podcast, and waits until Spotify says so. */
function pick(spotify, uri, context) {
  const playing = () => {
    try {
      return spotify.currentTrack.id()
    } catch (error) {
      return null
    }
  }
  const before = playing()
  if (context) spotify.playTrack(uri, { inContext: context })
  else spotify.playTrack(uri)
  const single = /^spotify:(track|episode):/.test(uri)
  for (let tries = 0; tries < 12; tries++) {
    delay(0.2)
    const now = playing()
    if (single ? now === uri : now && now !== before) return
  }
}

function run([action, uri, context]) {
  const place = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(bundle)
  if (action === 'installed') return String(!place.isNil())
  if (place.isNil()) return JSON.stringify({ state: 'missing' })

  const spotify = Application(bundle)
  if (action === 'start' || action === 'pick') ready(spotify)
  if (action === 'start') {
    spotify.play()
    delay(0.4)
  } else if (action === 'pick') pick(spotify, uri, context)
  // Everything below would open Spotify if it weren't running.
  if (!spotify.running()) return JSON.stringify({ state: 'closed' })

  if (action === 'play') spotify.play()
  else if (action === 'pause') spotify.pause()
  else if (action === 'next') spotify.nextTrack()
  else if (action === 'previous') spotify.previousTrack()
  else if (action === 'shuffle') spotify.shuffling = !spotify.shuffling()
  else if (action === 'show') spotify.activate()
  // Spotify answers before the change shows in what it reports.
  if (!['status', 'start', 'pick'].includes(action)) delay(0.25)

  return JSON.stringify({
    state: 'open',
    playing: spotify.playerState() === 'playing',
    shuffling: !!spotify.shuffling(),
    position: spotify.playerPosition() || 0,
    track: track(spotify),
  })
}
