import { skipToken, useQuery } from '@tanstack/react-query'
import { useNativeMailCache, useNativeMailServices } from './runtime'
import {
  requestUnsubscribe,
  unsubscribeKey,
  type UnsubscribeRequest,
  type UnsubscribeTarget,
} from './unsubscribe'

export function useUnsubscribe(target?: UnsubscribeTarget) {
  const cache = useNativeMailCache()
  const { gmail } = useNativeMailServices()
  const { data } = useQuery<UnsubscribeRequest>({
    queryKey: target ? unsubscribeKey(target) : ['native-unsubscribe', 'unavailable'],
    queryFn: skipToken,
    initialData: { state: 'available' },
    staleTime: Infinity,
    gcTime: Infinity,
  })
  return {
    state: data?.state ?? 'available',
    request: () => (target ? requestUnsubscribe(cache, gmail, target) : Promise.resolve()),
  }
}
