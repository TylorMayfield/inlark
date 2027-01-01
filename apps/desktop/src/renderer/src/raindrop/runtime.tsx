import {
  QueryClient,
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
} from '@tanstack/react-query'
import { Button, IconButton } from '@inlark/ui'
import { Bookmark as BookmarkIcon, X } from '@inlark/ui/icons'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { offerForLinks } from '../link-actions'
import type {
  Bookmark,
  BookmarkChange,
  BookmarkList,
  BookmarkQuery,
  RaindropAccount,
  RaindropServices,
  RaindropShelf,
} from './contracts'
import {
  placeName,
  raindropError,
  readPlace,
  unsorted,
  withoutRepeats,
  type RaindropPlace,
} from './model'
import './raindrop.css'

type Message = { text: string; action?: { label: string; run: () => void } }
type Lists = InfiniteData<BookmarkList, number>

const savedPlace = 'raindrop-place'
/** Raindrop looks up the title and picture of a new link after saving it. */
const lookups = [2500, 8000]

function useRaindropState(services: RaindropServices) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60_000,
            retry: (count, cause) => count < 1 && raindropError(cause).kind === 'network',
          },
        },
      }),
  )
  const [place, setPlace] = useState<RaindropPlace>(() => {
    try {
      return readPlace(localStorage.getItem(savedPlace))
    } catch {
      return { kind: 'all' }
    }
  })
  const [text, setText] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const [message, setMessage] = useState<Message | null>(null)
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const waiting = timers.current
    return () => waiting.forEach(clearTimeout)
  }, [])

  const go = (next: RaindropPlace) => {
    setPlace(next)
    setText('')
    setEditing(null)
    try {
      localStorage.setItem(savedPlace, JSON.stringify(next))
    } catch {
      // It also works without remembering the place.
    }
  }
  const connected = (account: RaindropAccount | null) => {
    client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'account' })
    client.setQueryData(['account'], account)
    go({ kind: 'all' })
  }
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['shelf'] }),
      client.invalidateQueries({ queryKey: ['list'] }),
    ])
  const patch = (change: (bookmarks: Bookmark[], query: BookmarkQuery) => Bookmark[]) => {
    for (const { queryKey } of client.getQueryCache().findAll({ queryKey: ['list'] }))
      client.setQueryData<Lists>(
        queryKey,
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              bookmarks: change(page.bookmarks, queryKey[1] as BookmarkQuery),
            })),
          },
      )
  }
  const failed = (cause: unknown, again?: () => void) => {
    const error = raindropError(cause)
    setMessage({
      text: error.message,
      // What may have gone through isn't offered again, and neither is what needs a new token.
      action:
        again && (error.kind === 'network' || error.kind === 'other')
          ? { label: 'Try again', run: again }
          : undefined,
    })
    void refresh()
  }
  const nameOf = (collection: number) =>
    placeName(
      collection === unsorted ? { kind: 'unsorted' } : { kind: 'collection', id: collection },
      client.getQueryData<RaindropShelf>(['shelf']),
    )

  /** Resolves to whether Raindrop has the change. */
  const change = async (bookmark: Bookmark, next: BookmarkChange): Promise<boolean> => {
    patch((all) => all.map((one) => (one.id === bookmark.id ? { ...one, ...next } : one)))
    try {
      await services.change(bookmark.id, next)
      void client.invalidateQueries({ queryKey: ['shelf'] })
      if (next.collection !== undefined) {
        void client.invalidateQueries({ queryKey: ['list'] })
        setMessage({ text: `Moved to ${nameOf(next.collection)}.` })
      }
      return true
    } catch (cause) {
      failed(cause, () => void change(bookmark, next))
      return false
    }
  }
  const leave = async (bookmark: Bookmark, work: () => Promise<unknown>, done: Message) => {
    patch((all) => all.filter(({ id }) => id !== bookmark.id))
    setEditing((id) => (id === bookmark.id ? null : id))
    try {
      await work()
      setMessage(done)
      void refresh()
    } catch (cause) {
      failed(cause)
    }
  }
  const restore = (bookmark: Bookmark, collection = unsorted) =>
    leave(bookmark, () => services.change(bookmark.id, { collection }), {
      text: `Restored to ${nameOf(collection)}.`,
    })
  const remove = (bookmark: Bookmark) =>
    leave(bookmark, () => services.trash(bookmark.id), {
      text: 'Moved to the trash.',
      action: { label: 'Undo', run: () => void restore(bookmark, bookmark.collection) },
    })
  const removeForever = (bookmark: Bookmark) =>
    leave(bookmark, () => services.remove(bookmark.id), { text: 'Deleted for good.' })

  /** Saves a link. Resolves to whether it is in Raindrop now. */
  const save = async (link: string, where: { collection?: number; tags?: string[] } = {}) => {
    try {
      const { bookmark, known } = await services.add(link, where)
      setMessage({
        text: known
          ? `Already in Raindrop, in ${nameOf(bookmark.collection)}.`
          : `Saved to ${nameOf(bookmark.collection)}.`,
        action: known ? undefined : { label: 'Undo', run: () => void remove(bookmark) },
      })
      if (known) return true
      for (const { queryKey } of client.getQueryCache().findAll({ queryKey: ['list'] })) {
        const query = queryKey[1] as BookmarkQuery
        const fits =
          !query.text &&
          !query.favorites &&
          (query.tag
            ? bookmark.tags.includes(query.tag)
            : query.collection === 0 || query.collection === bookmark.collection)
        if (fits)
          client.setQueryData<Lists>(
            queryKey,
            (data) =>
              data && {
                ...data,
                pages: data.pages.map((page, at) =>
                  at ? page : { ...page, bookmarks: [bookmark, ...page.bookmarks] },
                ),
              },
          )
      }
      void client.invalidateQueries({ queryKey: ['shelf'] })
      for (const wait of lookups) {
        const timer = setTimeout(() => {
          timers.current.delete(timer)
          void client.invalidateQueries({ queryKey: ['list'] })
        }, wait)
        timers.current.add(timer)
      }
      return true
    } catch (cause) {
      failed(cause)
      return false
    }
  }
  const createCollection = async (title: string) => {
    try {
      const made = await services.createCollection(title)
      client.setQueryData<RaindropShelf>(
        ['shelf'],
        (shelf) => shelf && { ...shelf, collections: [...shelf.collections, made] },
      )
      go({ kind: 'collection', id: made.id })
      return true
    } catch (cause) {
      failed(cause)
      return false
    }
  }
  const open = (bookmark: Pick<Bookmark, 'link'>) =>
    void services.open(bookmark.link).catch((cause: unknown) => failed(cause))

  return {
    client,
    services,
    place,
    go,
    text,
    setText,
    editing,
    setEditing,
    message,
    setMessage,
    connected,
    refresh,
    change,
    remove,
    removeForever,
    restore,
    save,
    createCollection,
    open,
  }
}

const Raindrop = createContext<ReturnType<typeof useRaindropState> | null>(null)

export function RaindropProvider({
  services,
  children,
}: {
  services: RaindropServices
  children: ReactNode
}) {
  return (
    <Raindrop.Provider value={useRaindropState(services)}>
      {children}
      <LinkSaving />
      <Status />
    </Raindrop.Provider>
  )
}

export function useRaindrop() {
  const raindrop = useContext(Raindrop)
  if (!raindrop) throw new Error('Raindrop screens require RaindropProvider.')
  return raindrop
}

export function useRaindropAccount() {
  const { client, services } = useRaindrop()
  return useQuery(
    { queryKey: ['account'], queryFn: services.status, staleTime: Infinity, retry: false },
    client,
  )
}

export function useShelf(enabled: boolean) {
  const { client, services } = useRaindrop()
  return useQuery({ queryKey: ['shelf'], queryFn: services.shelf, enabled }, client)
}

export function useBookmarks(query: BookmarkQuery, enabled: boolean) {
  const { client, services } = useRaindrop()
  const result = useInfiniteQuery(
    {
      queryKey: ['list', query],
      queryFn: ({ pageParam }) => services.list({ ...query, page: pageParam }),
      initialPageParam: 0,
      getNextPageParam: (last, _pages, page) => (last.more ? page + 1 : undefined),
      // While typing, the last results stay instead of the list flashing empty.
      placeholderData: query.text ? keepPreviousData : undefined,
      enabled,
    },
    client,
  )
  const pages = result.data?.pages
  return { ...result, bookmarks: pages && withoutRepeats(pages.flatMap((page) => page.bookmarks)) }
}

/** Offers every link in emails and notes to Raindrop, once it is connected. */
function LinkSaving() {
  const { save } = useRaindrop()
  const ready = !!useRaindropAccount().data
  const latest = useRef(save)
  useEffect(() => {
    latest.current = save
  })
  useEffect(() => {
    if (!ready) return
    return offerForLinks((url) => ({
      label: 'Save to Raindrop',
      icon: <BookmarkIcon size={14} />,
      onSelect: () => void latest.current(url),
    }))
  }, [ready])
  return null
}

/** What just happened, on whichever tab a link was saved from. */
function Status() {
  const { message, setMessage } = useRaindrop()
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), message.action ? 10_000 : 5000)
    return () => clearTimeout(timer)
  }, [message, setMessage])
  if (!message) return null
  return (
    <div role="status" className="raindrop-message">
      <span>{message.text}</span>
      {message.action && (
        <Button
          size="small"
          onClick={() => {
            setMessage(null)
            message.action!.run()
          }}
        >
          {message.action.label}
        </Button>
      )}
      <IconButton label="Dismiss" onClick={() => setMessage(null)}>
        <X size={14} aria-hidden />
      </IconButton>
    </div>
  )
}
