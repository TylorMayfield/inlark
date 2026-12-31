import type { ContactBook } from '../contacts'
import type { NotesProgress, NotesServices } from './contracts'

type Invoke = <T>(
  command: string,
  args?: Record<string, unknown> | Uint8Array,
  options?: { headers: Record<string, string> },
) => Promise<T>

/** Small enough that a long video never has to fit in memory. */
const partSize = 4 * 1024 * 1024

export function createNotesServices(
  invoke: Invoke,
  channel: <T>(receive: (message: T) => void) => unknown,
  fileSource: (path: string) => string,
): NotesServices {
  let folder: Promise<string> | undefined
  const filesFolder = () =>
    (folder ??= invoke<string>('notes_files_folder').catch((cause: unknown) => {
      folder = undefined
      throw cause
    }))
  return {
    list: () => invoke('notes_list'),
    read: (id) => invoke('notes_read', { id }),
    create: (page) => invoke('notes_create', { page }),
    save: (id, rev, change) => invoke('notes_save', { id, rev, change }),
    star: (id, starred) => invoke('notes_star', { id, starred }),
    arrange: (id, parent, before) => invoke('notes_arrange', { id, parent, before }),
    trash: (id) => invoke('notes_trash', { id }),
    restore: (id) => invoke('notes_restore', { id }),
    remove: (id) => invoke('notes_remove', { id }),
    search: (query) => invoke('notes_search', { query }),
    addFile: async (file, progress, signal) => {
      const id = await invoke<string>('notes_file_begin', { name: file.name, length: file.size })
      try {
        for (let at = 0; at < file.size; at += partSize) {
          const part = new Uint8Array(await file.slice(at, at + partSize).arrayBuffer())
          signal.throwIfAborted()
          await invoke('notes_file_append', part, { headers: { 'x-file': id } })
          progress(Math.min(1, (at + part.length) / file.size))
        }
        signal.throwIfAborted()
        return (await invoke<{ file: string }>('notes_file_finish', { id })).file
      } catch (cause) {
        await invoke('notes_file_cancel', { id }).catch(() => undefined)
        throw cause
      }
    },
    fileUrl: async (file) => {
      const path = await filesFolder()
      return fileSource(path + (path.includes('\\') ? '\\' : '/') + file)
    },
    readFile: async (file) =>
      new Uint8Array(await invoke<ArrayBuffer | number[]>('notes_file_read', { file })),
    openFile: (file) => invoke('notes_file_open', { file }),
    openFolder: () => invoke('notes_folder_open'),
    contacts: async () => (await invoke<ContactBook>('contacts_list')).contacts,
    openLink: (url) => invoke('open_mail_link', { url }),
    copy: (html, text) => invoke('copy_formatted', { html, text }),
    bucket: () => invoke('notes_bucket'),
    connect: (form) => invoke('notes_bucket_connect', { form }),
    disconnect: () => invoke('notes_bucket_disconnect'),
    sync: (progress) =>
      invoke('notes_sync', { progress: channel<NotesProgress>((now) => progress(now)) }),
  }
}
