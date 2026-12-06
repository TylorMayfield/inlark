import { createContext } from 'react'

export type CodexEmailContext = { subject: string; from: string; text: string; truncated: boolean }
export type CodexEmailSelection = {
  context: CodexEmailContext
  isCurrent: () => boolean
  openReply?: (body: string) => Promise<void>
}

export const CodexEmailBridge = createContext<{
  enabled: boolean
  askAbout: (email: CodexEmailSelection) => void
  clearEmailScope: () => void
  draftReply: (gist: string, context: CodexEmailContext) => Promise<string>
} | null>(null)

function clip(value: string, limit: number) {
  const clean = value.replace(/\x00/g, '�').replace(/\r\n?/g, '\n').trim()
  const bytes = new TextEncoder().encode(clean)
  if (bytes.length <= limit) return { value: clean, truncated: false }
  // Drop an incomplete UTF-8 sequence, not the last complete character.
  let end = limit
  while ((bytes[end] & 0xc0) === 0x80) end--
  return { value: new TextDecoder().decode(bytes.subarray(0, end)), truncated: true }
}

export function makeCodexEmailContext(
  subject: string,
  from: string,
  body: string,
): CodexEmailContext {
  const s = clip(subject, 512)
  const f = clip(from, 512)
  const t = clip(body, 12_000)
  return {
    subject: s.value,
    from: f.value,
    text: t.value,
    truncated: s.truncated || f.truncated || t.truncated,
  }
}
