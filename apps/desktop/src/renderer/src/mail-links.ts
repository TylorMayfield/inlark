/** Canonicalize sender web addresses before handing them to the native URL validator. */
export function mailLink(value: string): string | null {
  const text = value.trim()
  const candidate = text.startsWith('//') ? 'https:' + text : text
  if (
    candidate.length > 8192 ||
    !/^https?:\/\//i.test(candidate) ||
    /[\u0000-\u001f\u007f\\]/.test(candidate)
  )
    return null
  try {
    const url = new URL(candidate)
    if (!url.hostname || url.username || url.password || url.href.length > 8192) return null
    return url.href
  } catch {
    return null
  }
}

export type MailTextPart = { text: string; url?: string }

const openingBracket: Record<string, string | undefined> = { ')': '(', ']': '[', '}': '{' }

/** Keep prose and punctuation intact while making plain-text web addresses actionable. */
export function mailTextParts(value: string): MailTextPart[] {
  const parts: MailTextPart[] = []
  let end = 0
  for (const match of value.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"']+/gi)) {
    const token = match[0]
    if (token.length > 8192) continue
    const brackets: Record<string, number> = { '(': 0, ')': 0, '[': 0, ']': 0, '{': 0, '}': 0 }
    for (const char of token) if (char in brackets) brackets[char]++
    let length = token.length
    // Sentence punctuation and unmatched closing brackets belong to the surrounding prose.
    while (length) {
      const last = token[length - 1]
      const opening = openingBracket[last]
      if (/[.,;:!?]/.test(last)) length--
      else if (opening && brackets[last] > brackets[opening]) {
        brackets[last]--
        length--
      } else break
    }
    const text = token.slice(0, length)
    const url = mailLink(/^www\./i.test(text) ? 'https://' + text : text)
    if (!url) continue
    if (match.index > end) parts.push({ text: value.slice(end, match.index) })
    parts.push({ text, url })
    end = match.index + text.length
  }
  if (end < value.length) parts.push({ text: value.slice(end) })
  return parts
}
