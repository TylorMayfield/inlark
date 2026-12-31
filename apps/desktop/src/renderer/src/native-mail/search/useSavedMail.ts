import { useQuery } from '@tanstack/react-query'
import type { SavedMailStatus } from '../contracts'
import { useNativeMailCache, useNativeMailServices } from '../runtime'

export const savedMailKey = ['saved-mail-status'] as const
/** While mail is being saved, its progress is worth following. */
const following = 4_000
const settled = 60_000

const settling = (status?: SavedMailStatus) =>
  !!status?.enabled &&
  (!status.accounts.length || status.accounts.some(({ phase }) => phase === 'working'))

/** The copies of mail on this device, or nothing where there are none. */
export function useSavedMailStatus(enabled = true): SavedMailStatus | undefined {
  const cache = useNativeMailCache()
  const { saved } = useNativeMailServices()
  const { data } = useQuery(
    {
      queryKey: savedMailKey,
      queryFn: () => saved!.status(),
      enabled: enabled && !!saved,
      staleTime: 0,
      refetchInterval: ({ state }) => (settling(state.data) ? following : settled),
    },
    cache.client,
  )
  return data
}

/** What searching on this device can do for the accounts on screen. */
export function savedMailReach(
  status: SavedMailStatus | undefined,
  members: readonly string[],
): 'none' | 'part' | 'whole' {
  if (!status?.enabled || !members.length) return 'none'
  const copies = members.map((id) => status.accounts.find(({ accountId }) => accountId === id))
  // One account's mail missing without a word would look like it has no matches.
  if (!copies.every((copy) => copy && copy.phase !== 'unavailable' && copy.saved > 0)) return 'none'
  return copies.every((copy) => copy!.whole) ? 'whole' : 'part'
}
