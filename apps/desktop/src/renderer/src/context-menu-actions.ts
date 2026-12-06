import type { Conversation, MutationTarget } from '@inlark/core'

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
  if (!value) return null
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : null
  } catch {
    return null
  }
}
