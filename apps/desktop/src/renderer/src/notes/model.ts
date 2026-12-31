import type { NotePage, NotesError } from './contracts'

export const untitled = 'Untitled'
export const titleOf = (page: { title: string } | undefined) => page?.title.trim() || untitled

export function notesError(cause: unknown): NotesError {
  if (
    cause &&
    typeof cause === 'object' &&
    'message' in cause &&
    typeof cause.message === 'string' &&
    'kind' in cause &&
    typeof cause.kind === 'string'
  )
    return cause as NotesError
  return { kind: 'other', message: 'Something went wrong with your notes. Try again.' }
}

const inOrder = (a: NotePage, b: NotePage) =>
  a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

export type NoteTree = {
  byId: ReadonlyMap<string, NotePage>
  /** The pages directly under a page, or at the top level for null. */
  children: (id: string | null) => readonly NotePage[]
  /** From the top level down to the page's parent. */
  above: (id: string) => NotePage[]
  /** Whether `id` is `under` or somewhere beneath it. */
  within: (id: string, under: string) => boolean
}

/** Pages whose parent is missing or in Trash show at the top level, so none is ever out of reach. */
export function noteTree(pages: readonly NotePage[]): NoteTree {
  const live = pages.filter((page) => !page.deleted)
  const byId = new Map(live.map((page) => [page.id, page]))
  const parents = new Map<string, string | null>()
  for (const page of live) {
    const seen = new Set([page.id])
    let next = page.parent
    // Two computers can each move a page under the other's.
    while (next !== null && byId.has(next) && !seen.has(next)) {
      seen.add(next)
      next = byId.get(next)!.parent
    }
    const loops = next !== null && seen.has(next)
    const top = loops && page.id === [...seen].slice([...seen].indexOf(next!)).sort()[0]
    parents.set(page.id, page.parent && byId.has(page.parent) && !top ? page.parent : null)
  }
  const children = new Map<string | null, NotePage[]>()
  for (const page of live) {
    const parent = parents.get(page.id)!
    const list = children.get(parent)
    if (list) list.push(page)
    else children.set(parent, [page])
  }
  for (const list of children.values()) list.sort(inOrder)
  const above = (id: string) => {
    const found: NotePage[] = []
    let next = parents.get(id)
    while (next) {
      found.unshift(byId.get(next)!)
      next = parents.get(next)
    }
    return found
  }
  return {
    byId,
    children: (id) => children.get(id) ?? [],
    above,
    within: (id, under) => id === under || above(id).some((page) => page.id === under),
  }
}

/** The tree as the rows on screen. */
export function visibleRows(tree: NoteTree, expanded: ReadonlySet<string>) {
  const rows: { page: NotePage; depth: number; parent: string | null; more: boolean }[] = []
  const add = (parent: string | null, depth: number) => {
    for (const page of tree.children(parent)) {
      const more = tree.children(page.id).length > 0
      rows.push({ page, depth, parent, more })
      if (more && expanded.has(page.id)) add(page.id, depth + 1)
    }
  }
  add(null, 0)
  return rows
}

/** Pages found by name: those starting with the words first, then the newest. */
export function pagesNamed(pages: Iterable<NotePage>, query: string, limit = 8) {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const wanted = words.join(' ')
  return [...pages]
    .filter((page) => {
      const title = titleOf(page).toLocaleLowerCase()
      return !page.deleted && words.every((word) => title.includes(word))
    })
    .sort(
      (a, b) =>
        Number(titleOf(b).toLocaleLowerCase().startsWith(wanted)) -
          Number(titleOf(a).toLocaleLowerCase().startsWith(wanted)) ||
        b.updated.localeCompare(a.updated),
    )
    .slice(0, limit)
}

export type NoteFileKind = 'image' | 'video' | 'pdf'
const kinds: Record<string, NoteFileKind> = {
  mp4: 'video',
  m4v: 'video',
  mov: 'video',
  webm: 'video',
  pdf: 'pdf',
  ...Object.fromEntries(
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'heic', 'bmp', 'svg'].map((name) => [
      name,
      'image',
    ]),
  ),
}
export const fileKind = (name: string): NoteFileKind | undefined =>
  kinds[/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '']
export const acceptedFiles = (kind?: NoteFileKind) =>
  Object.keys(kinds)
    .filter((name) => !kind || kinds[name] === kind)
    .map((name) => '.' + name)
    .join(',')

/** Files copied from other apps arrive without a useful name. */
export function namedFile(file: File) {
  if (fileKind(file.name)) return file
  const extension = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/avif': 'avif',
    'image/heic': 'heic',
    'image/bmp': 'bmp',
    'image/svg+xml': 'svg',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
    'application/pdf': 'pdf',
  }[file.type]
  return extension
    ? new File([file], `${file.name || 'Pasted file'}.${extension}`, { type: file.type })
    : undefined
}

const pageFile = /^([^/\\?#:]+)\.md$/i
/** The page an address inside a page points to. */
export function linkedPage(href: string) {
  const name = pageFile.exec(href)?.[1]
  if (!name) return undefined
  try {
    return decodeURIComponent(name)
  } catch {
    return undefined
  }
}
export const pageHref = (id: string) =>
  encodeURIComponent(id).replace(/[()']/g, (c) => '%' + c.charCodeAt(0).toString(16)) + '.md'

const noteFile = /^\.\.\/files\/([^/\\?#]+)$/
export const linkedFile = (src: string) => noteFile.exec(src)?.[1]
export const fileHref = (file: string) => '../files/' + file
