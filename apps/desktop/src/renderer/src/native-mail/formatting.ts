import { convert } from 'html-to-text'
import type { NativeAddress, NativeBody } from './contracts'

export function addresses(list?: NativeAddress[] | null): string {
  return (
    list
      ?.map(({ name, email }) => (name && name !== email ? `${name} <${email}>` : email))
      .join(', ') || 'Unknown sender'
  )
}
export function when(date?: string | null): string {
  if (!date) return ''
  const parsed = new Date(date)
  return Number.isNaN(parsed.valueOf()) ? '' : parsed.toLocaleString()
}
export function messageText(message: NativeBody): string {
  if (message.textBody?.trim()) return message.textBody
  if (message.htmlBody) {
    try {
      return convert(message.htmlBody, {
        wordwrap: false,
        selectors: [
          { selector: 'a', options: { ignoreHref: true } },
          { selector: 'img', format: 'skip' },
        ],
        limits: { maxInputLength: 1_000_000, maxDepth: 60, maxChildNodes: 25000 },
      })
    } catch {
      /* Safe fallback for unsupported markup. */
    }
  }
  return message.preview || 'No readable body was returned.'
}
