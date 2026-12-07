import type { Conversation, MutationTarget } from '@inlark/core'
import { mailLink } from './mail-links'

/** Never let a selection elsewhere redirect an action on the clicked conversation. */
export function conversationContextTargets(
  clicked: Pick<Conversation, 'key' | 'id' | 'accountId'>,
  conversations: readonly Pick<Conversation, 'key' | 'id' | 'accountId'>[],
  selected: ReadonlySet<string>,
  allMatching: boolean,
): MutationTarget[] | undefined {
  // Undefined is the existing mutation API's explicit "all matching" scope.
  if (allMatching) return undefined
  const chosen = selected.has(clicked.key)
    ? conversations.filter((item) => selected.has(item.key))
    : [clicked]
  return chosen.map((item) => ({ accountId: item.accountId, threadId: item.id }))
}

export function contextWebLink(value: string | null | undefined): string | null {
  return value ? mailLink(value) : null
}
