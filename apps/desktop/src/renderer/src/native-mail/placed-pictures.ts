import { imageType } from './attachment-preview'
import { attachmentQuery } from './attachment-query'
import type { NativeAttachment, NativeBody, NativeGmailClient } from './contracts'

/** Pictures bigger than this stay with the files. Sizes are as sent, a third over the original. */
const maxPicture = 7_000_000
const maxPictures = 40
/** Pictures loaded before their email is opened, so they never fill memory on their own. */
const maxPreloaded = 400_000
/** As long as the emails they belong to. */
const keepFor = 30 * 60_000

/** An email's HTML refers to its own pictures by `cid:` address, sometimes encoded. */
export function pictureId(address: string): string | null {
  const raw = /^\s*cid:(.+?)\s*$/i.exec(address)?.[1]?.replace(/&amp;/gi, '&')
  if (!raw) return null
  try {
    return decodeURIComponent(raw).toLowerCase()
  } catch {
    return raw.toLowerCase()
  }
}

export type PlacedPictures = ReadonlyMap<string, NativeAttachment>
const found = new WeakMap<NativeBody, PlacedPictures>()

/** The attached pictures that an email shows inside its text, by the id its HTML uses. */
export function placedPictures(body: NativeBody): PlacedPictures {
  let result = found.get(body)
  if (!result) {
    const attached = new Map<string, NativeAttachment>()
    for (const file of body.attachments ?? []) {
      const id = file.contentId?.toLowerCase()
      const type = file.contentType.toLowerCase()
      const picture =
        (type.startsWith('image/') && !type.includes('svg')) || type === 'application/octet-stream'
      if (id && picture && (file.size ?? 0) <= maxPicture && !attached.has(id))
        attached.set(id, file)
    }
    const placed = new Map<string, NativeAttachment>()
    if (attached.size && body.htmlBody)
      for (const [, double, single, bare] of body.htmlBody.matchAll(
        /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi,
      )) {
        const id = pictureId(double ?? single ?? bare ?? '')
        const file = id && attached.get(id)
        if (file && placed.size < maxPictures) placed.set(id, file)
      }
    found.set(body, (result = placed))
  }
  return result
}

/** A picture ready for an email's document, or null if the file isn't really a picture. */
export function pictureSource(base64: string): string | null {
  try {
    const start = Uint8Array.from(atob(base64.slice(0, 64)), (char) => char.charCodeAt(0))
    const type = imageType(start)
    return type && `data:${type};base64,${base64}`
  } catch {
    return null
  }
}

export const pictureQuery = (
  gmail: Pick<NativeGmailClient, 'attachment'>,
  accountId: string,
  emailId: string,
  file: NativeAttachment,
) => attachmentQuery(gmail, accountId, emailId, file.id, keepFor)

/** The pictures worth having before an email is opened: the small ones, such as signatures. */
export function picturesToPreload(body: NativeBody): NativeAttachment[] {
  let room = maxPreloaded
  return [...new Set(placedPictures(body).values())].filter((file) => {
    if (file.size == null || file.size > room) return false
    room -= file.size
    return true
  })
}
