import type { HeldMessage } from './NativeComposer'

const key = (accountId: string) => `inlark.unsent-message.v1:${accountId}`

/** Remembers that a message is waiting to go, in case inlark closes before it does. */
export function noteHeldMessage(accountId: string, { saved, files }: HeldMessage) {
  try {
    localStorage.setItem(key(accountId), JSON.stringify({ saved, files: files > 0 }))
  } catch {
    /* The message still sends; only the explanation after an early exit is lost. */
  }
}

export function forgetHeldMessage(accountId: string) {
  try {
    localStorage.removeItem(key(accountId))
  } catch {
    /* Nothing was saved. */
  }
}

/** What to tell the user if inlark closed before their last message went. Read once. */
export function takeUnsentNotice(accountId: string) {
  try {
    const raw = localStorage.getItem(key(accountId))
    if (!raw) return undefined
    forgetHeldMessage(accountId)
    const { saved, files } = JSON.parse(raw) as { saved?: boolean; files?: boolean }
    return (
      'inlark closed before your last message was sent.' +
      (saved ? ' It’s saved in Drafts.' : '') +
      (saved && files ? ' Attach its files again before sending.' : '')
    )
  } catch {
    return undefined
  }
}
