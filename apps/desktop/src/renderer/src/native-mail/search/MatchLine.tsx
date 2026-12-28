import type { NativeMessage } from '../contracts'
import { messageSnippet, messageText } from '../formatting'
import { useSavedBody } from '../inbox/useSavedBody'
import { matchExcerpt, splitMatches } from './people-search'

/** Text with the searched words picked out. */
export function Marked({ text, words }: { text: string; words: readonly string[] }) {
  return splitMatches(text, words).map((part, index) =>
    index % 2 ? (
      <mark key={index} className="mail-match">
        {part}
      </mark>
    ) : (
      part
    ),
  )
}

/** The words of a message around what was searched for, once its text is saved on this device. */
export function MatchLine({
  accountId,
  message,
  words,
}: {
  accountId: string
  message: NativeMessage
  words: readonly string[]
}) {
  const body = useSavedBody(accountId, message.id)
  if (!body && !message.preview) return null
  const text =
    (body && (matchExcerpt(messageText(body), words) || messageSnippet(body))) || message.preview
  return (
    <span className="min-w-0 truncate text-muted">
      <Marked text={text ?? ''} words={words} />
    </span>
  )
}
