export type RaindropError = {
  kind: 'signIn' | 'network' | 'unconfirmed' | 'other'
  message: string
}
export type RaindropAccount = { name: string }

export type RaindropCollection = {
  id: number
  title: string
  parent: number | null
  count: number
}
export type RaindropTag = { name: string; count: number }
export type RaindropShelf = {
  collections: RaindropCollection[]
  tags: RaindropTag[]
  all: number
  unsorted: number
  favorites: number
  trash: number
}

export type Bookmark = {
  id: number
  link: string
  title: string
  excerpt: string
  note: string
  domain: string
  cover: string | null
  tags: string[]
  favorite: boolean
  collection: number
  created: string | null
}
export type BookmarkList = { bookmarks: Bookmark[]; more: boolean }
export type BookmarkQuery = {
  collection: number
  text?: string
  tag?: string
  favorites?: boolean
}
/** Whatever is left out stays as it is. */
export type BookmarkChange = Partial<
  Pick<Bookmark, 'title' | 'note' | 'tags' | 'favorite' | 'collection'>
>

export type RaindropServices = {
  status(): Promise<RaindropAccount | null>
  connect(token: string): Promise<RaindropAccount>
  disconnect(): Promise<void>
  shelf(): Promise<RaindropShelf>
  list(query: BookmarkQuery & { page: number }): Promise<BookmarkList>
  /** `known` when it was in Raindrop before, so nothing was added. */
  add(
    link: string,
    place: { collection?: number; tags?: string[] },
  ): Promise<{ bookmark: Bookmark; known: boolean }>
  change(id: number, change: BookmarkChange): Promise<Bookmark>
  trash(id: number): Promise<void>
  /** Deletes for good, and only what is in the trash. */
  remove(id: number): Promise<void>
  createCollection(title: string): Promise<RaindropCollection>
  open(url: string): Promise<void>
}
