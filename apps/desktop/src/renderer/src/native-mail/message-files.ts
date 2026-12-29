import type { NativeAttachment, NativeBody } from './contracts'
import { placedPictures } from './placed-pictures'

/** Signature logos and icons are small. A larger picture is probably worth seeing. */
const maxDecoration = 64 * 1024
/** The names Outlook gives pictures it places inside a message. */
const placedName = /^(?:image\d{3,}|outlook-[\w-]+)\.(?:png|jpe?g|gif|bmp)$/i

function placedIds(html: string): Set<string> {
  const ids = new Set<string>()
  for (const [, raw] of html.matchAll(/\bcid:([^"'\s<>)]+)/gi)) {
    const id = raw!.replace(/&amp;/gi, '&')
    try {
      ids.add(decodeURIComponent(id).toLowerCase())
    } catch {
      ids.add(id.toLowerCase())
    }
  }
  return ids
}

export type SortedFiles = { files: NativeAttachment[]; pictures: NativeAttachment[] }
const sorted = new WeakMap<NativeBody, SortedFiles>()

/**
 * Separates files someone attached from the small pictures an email is decorated with. Small
 * pictures that show in the text are in neither.
 */
export function sortFiles(body: NativeBody): SortedFiles {
  let result = sorted.get(body)
  if (!result) {
    const attachments = body.attachments ?? []
    const placed = attachments.length ? placedIds(body.htmlBody ?? '') : new Set<string>()
    const shown = new Set(placedPictures(body).values())
    result = { files: [], pictures: [] }
    for (const file of attachments) {
      const decoration =
        file.contentType.toLowerCase().startsWith('image/') &&
        file.size != null &&
        file.size <= maxDecoration &&
        (placedName.test(file.filename) ||
          (!!file.contentId && placed.has(file.contentId.toLowerCase())))
      if (!decoration) result.files.push(file)
      else if (!shown.has(file)) result.pictures.push(file)
    }
    sorted.set(body, result)
  }
  return result
}
