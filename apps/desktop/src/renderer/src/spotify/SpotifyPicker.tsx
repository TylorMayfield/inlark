import { Button, IconButton, Spinner } from '@inlark/ui'
import { ArrowLeft, ChevronRight } from '@inlark/ui/icons'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useSavedPreference } from '../saved-preference'
import type { SpotifyItem, SpotifyList, SpotifySection } from './contracts'
import {
  useSpotifyAccount,
  useSpotifyEpisodes,
  useSpotifyList,
  useSpotifySearch,
  useSpotifySignIn,
} from './library'
import { isPodcast, itemDetail, spotifyProblem } from './model'
import { Artwork } from './SpotifyInNotch'

/** The library and search, or the episodes of one podcast. */
export type PickerView = 'library' | SpotifyItem

interface Actions {
  show: (view: PickerView) => void
  leave: () => void
  play: (item: SpotifyItem) => void
}

const lists: readonly (readonly [SpotifyList, string, string])[] = [
  ['recent', 'Recent', 'Songs you play on Spotify show up here.'],
  ['playlists', 'Playlists', 'You have no playlists yet.'],
  ['podcasts', 'Podcasts', 'You don’t follow any podcasts yet.'],
]
const headings: Record<SpotifySection['kind'], string> = {
  songs: 'Songs',
  podcasts: 'Podcasts',
  episodes: 'Episodes',
  artists: 'Artists',
  albums: 'Albums',
  playlists: 'Playlists',
}

/** Moves between the text field and the rows below it. */
function arrows(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const stops = [
    ...event.currentTarget.querySelectorAll<HTMLElement>('[data-picker-field], [data-picker-row]'),
  ]
  const at = stops.indexOf(document.activeElement as HTMLElement)
  // From anything else, such as Back, down goes to the first of them.
  const next = stops[event.key === 'ArrowDown' ? at + 1 : at - 1]
  if (!next) return
  event.preventDefault()
  next.focus()
}

/** Finds something new to play, inside the open notch. */
export function SpotifyPicker({ view, ...actions }: { view: PickerView } & Actions) {
  const [text, setText] = useState('')
  const account = useSpotifyAccount()
  return (
    <div className="flex h-[376px] flex-col" onKeyDown={arrows}>
      {account.data === 'connected' ? (
        view === 'library' ? (
          <Library text={text} setText={setText} {...actions} />
        ) : (
          <Episodes podcast={view} {...actions} />
        )
      ) : (
        <>
          <Header title="Pick something to play" back={actions.leave} />
          <Connect />
        </>
      )}
    </div>
  )
}

function Header({ title, back }: { title: string; back: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => button.current?.focus(), [])
  return (
    <div className="flex h-8 items-center gap-2">
      <IconButton ref={button} label="Back" className="notch-back" onClick={back}>
        <ArrowLeft size={15} aria-hidden />
      </IconButton>
      <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium">{title}</h2>
    </div>
  )
}

function Connect() {
  const account = useSpotifyAccount()
  const { connect, cancel, problem } = useSpotifySignIn()
  if (account.isPending) return null
  const expired = account.data === 'expired'
  return (
    <div className="grid flex-1 place-content-center justify-items-center gap-3 px-4 text-center text-xs leading-relaxed text-white/70">
      <p role="status">
        {account.error
          ? spotifyProblem(account.error).message
          : connect.isPending
            ? 'Finish signing in to Spotify in your browser.'
            : problem ||
              (expired
                ? 'Your Spotify sign-in has ended. Spotify asks for a new one every six months.'
                : 'To search Spotify and see your playlists and podcasts here, connect your account in Settings, under Integrations.')}
      </p>
      {connect.isPending ? (
        <Button onClick={cancel}>Cancel</Button>
      ) : account.error ? (
        <Button onClick={() => void account.refetch()}>Try again</Button>
      ) : (
        expired && <Button onClick={() => connect.mutate(undefined)}>Connect again</Button>
      )}
    </div>
  )
}

function Library({
  text,
  setText,
  show,
  leave,
  play,
}: { text: string; setText: (text: string) => void } & Actions) {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])
  const [list, setList] = useSavedPreference(
    'workspace',
    'spotify-list',
    'playlists',
    (value): value is SpotifyList => lists.some(([id]) => id === value),
  )
  const searching = !!text.trim()
  const listed = useSpotifyList(list, !searching)
  const { results, settled } = useSpotifySearch(text, searching)
  const choose = (item: SpotifyItem) => (isPodcast(item) ? show(item) : play(item))
  const first = settled ? results.data?.[0]?.items[0] : undefined
  return (
    <>
      <div className="flex h-8 items-center gap-2">
        <IconButton label="Back to the player" className="notch-back" onClick={leave}>
          <ArrowLeft size={15} aria-hidden />
        </IconButton>
        <input
          ref={field}
          data-picker-field
          type="text"
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && first) choose(first)
          }}
          aria-label="Search Spotify"
          placeholder="Search music and podcasts"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={200}
          className="h-8 min-w-0 flex-1 rounded-full border-0 bg-white/12 px-3.5 text-[13px] text-white outline-none select-text placeholder:text-white/50 focus:bg-white/16"
        />
      </div>
      {!searching && (
        <div role="group" aria-label="Your library" className="mt-2.5 flex gap-1">
          {lists.map(([id, name]) => (
            <button
              key={id}
              type="button"
              aria-pressed={list === id}
              onClick={() => setList(id)}
              className="h-6 rounded-full px-2.5 text-[11px] font-medium text-white/60 hover:text-white focus-visible:outline-2 focus-visible:outline-[#aaa6ec] aria-pressed:bg-white/16 aria-pressed:text-white"
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <Results
        // Another list starts at its top.
        key={searching ? 'search' : list}
        query={searching ? results : listed}
        empty={
          searching
            ? `Nothing on Spotify for “${text.trim()}”.`
            : lists.find(([id]) => id === list)![2]
        }
        sections={
          searching ? results.data : listed.data && [{ kind: undefined, items: listed.data }]
        }
        choose={choose}
      />
    </>
  )
}

function Episodes({ podcast, show, play }: { podcast: SpotifyItem } & Actions) {
  const episodes = useSpotifyEpisodes(podcast.uri)
  return (
    <>
      <Header title={podcast.name} back={() => show('library')} />
      <Results
        query={episodes}
        empty="This podcast has no episodes you can play."
        sections={episodes.data && [{ kind: undefined, items: episodes.data }]}
        choose={play}
      />
    </>
  )
}

function Results({
  query,
  sections,
  empty,
  choose,
}: {
  query: { isPending: boolean; error: unknown; refetch: () => unknown }
  sections: readonly { kind?: SpotifySection['kind']; items: SpotifyItem[] }[] | undefined
  empty: string
  choose: (item: SpotifyItem) => void
}) {
  const count = sections?.reduce((sum, { items }) => sum + items.length, 0) ?? 0
  if (!count)
    return (
      <div
        role="status"
        className="grid flex-1 place-content-center justify-items-center gap-3 px-4 text-center text-xs text-white/65"
      >
        {query.error ? (
          <>
            {spotifyProblem(query.error).message}
            <Button onClick={() => void query.refetch()}>Try again</Button>
          </>
        ) : query.isPending ? (
          <>
            <Spinner />
            <span className="sr-only">Loading…</span>
          </>
        ) : (
          empty
        )}
      </div>
    )
  return (
    <div className="notch-list mt-2 min-h-0 flex-1 overflow-y-auto">
      {sections!.map(({ kind, items }) => (
        <section key={kind ?? 'all'} aria-label={kind && headings[kind]}>
          {kind && (
            <h3 className="px-2 pt-2 pb-1 text-[11px] font-medium text-white/50">
              {headings[kind]}
            </h3>
          )}
          {items.map((item) => (
            <Row key={item.uri} item={item} choose={choose} />
          ))}
        </section>
      ))}
    </div>
  )
}

function Row({ item, choose }: { item: SpotifyItem; choose: (item: SpotifyItem) => void }) {
  const detail = itemDetail(item, navigator.language)
  return (
    <button
      type="button"
      data-picker-row
      title={[item.name, detail].filter(Boolean).join('\n')}
      onClick={() => choose(item)}
      className="flex h-12 w-full items-center gap-2.5 rounded-lg px-2 text-left hover:bg-white/10 focus-visible:bg-white/14 focus-visible:outline-none"
    >
      <Artwork
        track={item}
        className={`size-9 ${item.uri.startsWith('spotify:artist:') ? 'rounded-full' : 'rounded-[4px]'}`}
      />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-[13px] leading-4.5 font-medium">{item.name}</span>
        {detail && <span className="truncate text-[11px] leading-4 text-white/60">{detail}</span>}
      </span>
      {isPodcast(item) && <ChevronRight size={14} className="shrink-0 text-white/40" aria-hidden />}
    </button>
  )
}
