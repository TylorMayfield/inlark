import { useState } from 'react'
import type { NativeMessage } from '../contracts'

/**
 * Mail that was unread when the list was opened. Lists that put unread mail first keep these in
 * place once read, so a row never moves away while its email is open beside it.
 */
export function useHeldUnread(
  scope: string,
  messages: readonly NativeMessage[],
): ReadonlySet<string> {
  const [held, setHeld] = useState<{ scope: string; ids: ReadonlySet<string> }>({
    scope,
    ids: new Set(),
  })
  const known = held.scope === scope ? held.ids : new Set<string>()
  const fresh = messages.filter(
    (message) => message.keywords && !message.keywords.$seen && !known.has(message.id),
  )
  if (!fresh.length && held.scope === scope) return known
  const ids = new Set([...known, ...fresh.map(({ id }) => id)])
  setHeld({ scope, ids })
  return ids
}
