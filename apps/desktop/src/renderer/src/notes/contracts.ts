import type { Contact } from '../contacts'

export type NotePage = {
  id: string
  title: string
  /** An emoji. */
  icon: string | null
  parent: string | null
  order: number
  starred: boolean
  created: string
  updated: string
  /** When it was moved to Trash. */
  deleted: string | null
  /** The first lines, as plain text. */
  preview: string
  /** The pages this one links to. */
  links: string[]
}
/** `rev` says which version was read. Saving over any other version keeps both. */
export type OpenNote = { page: NotePage; body: string; rev: string }
export type NoteChange = { title: string; icon: string | null; body: string }
export type SavedNote = {
  page: NotePage
  rev: string
  /** The page had changed elsewhere, so this was saved as a page of its own. */
  copied: boolean
}
export type NewNote = {
  title?: string
  icon?: string | null
  parent?: string | null
  body?: string
}
export type NoteMatch = { id: string; snippet: string }

export type NotesBucket = {
  bucket: string
  folder: string
  /** Absent for Amazon S3. */
  endpoint: string | null
  region: string
  /** When everything was last the same on both sides. */
  finished: string | null
}
export type NotesBucketForm = {
  endpoint: string
  region: string
  bucket: string
  folder: string
  keyId: string
  secret: string
}
export type NotesProgress = { done: number; total: number }
export type NotesSyncResult = {
  received: boolean
  /** Pages that were changed on both sides, with the page the other version was kept as. */
  copies: { id: string; copy: string }[]
  problem: string | null
  finished: string | null
}
export type NotesErrorKind = 'signIn' | 'form' | 'network' | 'stopped' | 'other'
export type NotesError = { kind: NotesErrorKind; message: string }

export type NotesServices = {
  /** The people saved on this computer, whom a page can link to. */
  contacts: () => Promise<Contact[]>
  list: () => Promise<NotePage[]>
  read: (id: string) => Promise<OpenNote>
  create: (page: NewNote) => Promise<NotePage>
  save: (id: string, rev: string, change: NoteChange) => Promise<SavedNote>
  star: (id: string, starred: boolean) => Promise<void>
  /** Moves a page under `parent`, ahead of `before` or to the end. */
  arrange: (id: string, parent: string | null, before: string | null) => Promise<void>
  trash: (id: string) => Promise<void>
  restore: (id: string) => Promise<void>
  /** Deletes a page in Trash for good. */
  remove: (id: string) => Promise<void>
  search: (query: string) => Promise<NoteMatch[]>
  /** Copies a file into the notes and returns its name there. */
  addFile: (file: File, progress: (done: number) => void, signal: AbortSignal) => Promise<string>
  /** The address a picture or video can be shown from. */
  fileUrl: (file: string) => Promise<string>
  readFile: (file: string) => Promise<Uint8Array>
  openFile: (file: string) => Promise<void>
  openFolder: () => Promise<void>
  openLink: (url: string) => Promise<void>
  /** Puts both on the clipboard. The app that is pasted into picks one. */
  copy: (html: string, text: string) => Promise<void>
  bucket: () => Promise<NotesBucket | null>
  connect: (form: NotesBucketForm) => Promise<NotesBucket>
  disconnect: () => Promise<void>
  /** Null when no bucket is connected. */
  sync: (progress: (now: NotesProgress) => void) => Promise<NotesSyncResult | null>
}
