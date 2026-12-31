import { convert } from 'html-to-text'
import type { NativeBody } from '../contracts'

const maxInput = 300_000
const texts = new WeakMap<object, string>()

/** A message as lines of text, one table cell to a line, without the mail it quotes. */
export function answerText(message: NativeBody): string {
  let text = texts.get(message)
  if (text === undefined) {
    text = read(message)
      .replace(/[\u00a0\u2007\u202f]/g, ' ')
      .replace(/[\u200b-\u200d\u2060\ufeff\u00ad\u034f]/g, '')
      .split(/\n(?:On .+wrote:|[- ]*Original Message[- ]*|[- ]*Forwarded message[- ]*)\s*\n/i)[0]!
      .replace(/[ \t]+/g, ' ')
      .replace(/ ?\n\s*/g, '\n')
      .trim()
    texts.set(message, text)
  }
  return text
}

function read(message: NativeBody): string {
  // Shops often send a text part that only says to open the HTML one.
  const plain = message.textBody?.trim() ?? ''
  if (!message.htmlBody || message.htmlBody.length > maxInput) return plain.slice(0, maxInput)
  try {
    const cell = { format: 'block', options: { leadingLineBreaks: 1, trailingLineBreaks: 1 } }
    const html = convert(message.htmlBody, {
      wordwrap: false,
      selectors: [
        { selector: 'a', options: { ignoreHref: true } },
        { selector: 'img', format: 'skip' },
        { selector: 'td', ...cell },
        { selector: 'th', ...cell },
        ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
          selector,
          options: { uppercase: false },
        })),
      ],
      limits: { maxInputLength: maxInput, maxDepth: 60, maxChildNodes: 25_000 },
    })
    return html.trim() || plain
  } catch {
    return plain
  }
}

/** Facts some senders add for mail apps to read (schema.org JSON-LD), as a flat list of objects. */
export function structuredData(message: NativeBody): Record<string, unknown>[] {
  const html = message.htmlBody
  if (!html || html.length > 1_000_000 || !/application\/ld\+json/i.test(html)) return []
  const found: Record<string, unknown>[] = []
  const collect = (value: unknown, depth: number) => {
    if (depth > 6 || found.length > 50 || typeof value !== 'object' || value === null) return
    if (Array.isArray(value)) for (const item of value) collect(item, depth + 1)
    else {
      if ('@type' in value) found.push(value as Record<string, unknown>)
      for (const item of Object.values(value)) collect(item, depth + 1)
    }
  }
  const scripts = /<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi
  for (const [, source] of html.matchAll(scripts)) {
    try {
      collect(JSON.parse(source!), 0)
    } catch {
      // Malformed facts are no facts. The text may still say it.
    }
  }
  return found
}
export const typeOf = (item: Record<string, unknown>) =>
  String(Array.isArray(item['@type']) ? item['@type'][0] : item['@type']).replace(/^.*[/#]/, '')
