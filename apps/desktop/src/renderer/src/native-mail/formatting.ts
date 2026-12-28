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
const converted = new WeakMap<NativeBody, string>()
/** Converting HTML is slow and callers ask on every render, so each saved message converts once. */
export function messageText(message: NativeBody): string {
  let text = converted.get(message)
  if (text === undefined) {
    text = readableText(message)
    converted.set(message, text)
  }
  return text
}
const snippets = new WeakMap<NativeBody, string>()
/** The opening words of a message on one line, without the mail it quotes. */
export function messageSnippet(message: NativeBody): string {
  let snippet = snippets.get(message)
  if (snippet === undefined) {
    const text = readableText(message, 200_000)
    const own = text
      .split(/^\s*(?:On\b[^\n]*(?:\n[^\n]*)?\bwrote:|-{2,}\s*Original Message\s*-{2,})\s*$/im, 1)[0]
      .replace(/^\s*>.*$/gm, '')
    snippet = (own.trim() ? own : text).replace(/\s+/g, ' ').trim().slice(0, 240)
    snippets.set(message, snippet)
  }
  return snippet
}
function readableText(message: NativeBody, maxInputLength = 1_000_000): string {
  if (message.textBody?.trim()) return message.textBody
  if (message.htmlBody) {
    try {
      return convert(message.htmlBody, {
        wordwrap: false,
        selectors: [
          { selector: 'a', options: { ignoreHref: true } },
          { selector: 'img', format: 'skip' },
        ],
        limits: { maxInputLength, maxDepth: 60, maxChildNodes: 25000 },
      })
    } catch {
      /* Safe fallback for unsupported markup. */
    }
  }
  return message.preview || 'No readable body was returned.'
}
