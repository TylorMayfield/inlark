import type { RepositoryTaskImage } from '@inlark/core'

export const taskImageAccept = 'image/png,image/jpeg,image/webp,image/gif'
export const taskImageLimit = 10 * 1024 * 1024
export const taskImageCount = 4

/** Captured images already have a gallery; keep their raw local paths out of the reply. */
export function taskImageMessageText(text: string, images: RepositoryTaskImage[]) {
  if (!images.length) return text
  return text
    .replace(
      /(`+|~{3,})[\s\S]*?(?:\1|$)|(!?)\[([^\]]*)\]\(([^)]+)\)/g,
      (match, code, embedded, label, target: string) => {
        if (code) return match
        const path = target.trim().replace(/^<|>$/g, '')
        if (path.includes('://') || path.startsWith('data:')) return match
        return images.some((image) => image.source === path) ? (embedded ? '' : label) : match
      },
    )
    .trim()
}

export function validTaskImages(value: unknown): value is RepositoryTaskImage[] {
  return (
    Array.isArray(value) &&
    value.length <= taskImageCount &&
    value.every(
      (image) =>
        image &&
        typeof image.id === 'string' &&
        /^[a-f\d]{64}$/.test(image.id) &&
        typeof image.name === 'string' &&
        image.name.length <= 160 &&
        taskImageAccept.split(',').includes(image.mimeType) &&
        Number.isSafeInteger(image.bytes) &&
        image.bytes > 0 &&
        image.bytes <= taskImageLimit,
    )
  )
}

export function taskImageSelectionError(images: RepositoryTaskImage[], files: File[]) {
  if (images.length + files.length > taskImageCount) return 'Attach up to four images per message.'
  if (files.some((file) => !taskImageAccept.split(',').includes(file.type)))
    return 'Choose a PNG, JPEG, WebP, or GIF image.'
  if (files.some((file) => file.size === 0 || file.size > taskImageLimit))
    return 'Images must be smaller than 10 MB.'
  if (
    images.reduce((total, image) => total + image.bytes, 0) +
      files.reduce((total, file) => total + file.size, 0) >
    20 * 1024 * 1024
  )
    return 'Keep the images in one message under 20 MB.'
  return ''
}

export function readTaskImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Could not read this image.'))
    reader.onerror = () => reject(new Error('Could not read this image.'))
    reader.onabort = () => reject(new Error('Image attachment cancelled.'))
    reader.readAsDataURL(file)
  })
}
