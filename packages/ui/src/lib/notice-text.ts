/**
 * Splits a message into what happened and what to do about it. The first sentence becomes the
 * heading; the rest supports it. Addresses such as example.com never end a sentence.
 */
export function splitNotice(text: string): { title: string; detail?: string } {
  const trimmed = text.trim()
  const end = /[.!?][”’"')]*\s+(?=[\p{Lu}\d“"'‘(])/u.exec(trimmed)
  if (!end) return { title: trimmed }
  return {
    title: trimmed.slice(0, end.index + end[0].trimEnd().length),
    detail: trimmed.slice(end.index + end[0].length),
  }
}
