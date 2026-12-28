import { useCallback, useSyncExternalStore } from 'react'
import { nativeMailKeys } from '../../native-mail-cache'
import type { NativeBody } from '../contracts'
import { useNativeMailCache } from '../runtime'

/** A message's text if it is saved on this device. Watches for it without ever asking. */
export function useSavedBody(accountId: string, id: string): NativeBody | undefined {
  const cache = useNativeMailCache()
  return useSyncExternalStore(
    useCallback((changed) => cache.client.getQueryCache().subscribe(changed), [cache]),
    () => cache.client.getQueryData<NativeBody>(nativeMailKeys.message('gmail', accountId, id)),
  )
}
