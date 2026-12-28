import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { nativeMailKeys } from '../../native-mail-cache'
import { attachmentData } from '../attachment-data'
import type { NativeGmailClient } from '../contracts'
import { useNativeMailServices } from '../runtime'

/** Kept a short while, so previewing a file and then saving it fetches it once. */
const attachmentQuery = (
  gmail: NativeGmailClient,
  accountId: string,
  emailId: string,
  partId: string,
) =>
  queryOptions({
    queryKey: nativeMailKeys.attachment(accountId, emailId, partId),
    queryFn: () => gmail.attachment(accountId, emailId, partId),
    staleTime: Infinity,
    gcTime: 60_000,
  })

export function useAttachmentFetch(accountId: string, emailId: string) {
  const { gmail } = useNativeMailServices()
  const client = useQueryClient()
  return (partId: string) => client.fetchQuery(attachmentQuery(gmail, accountId, emailId, partId))
}

export function useAttachmentBytes(accountId: string, emailId: string, partId: string) {
  const { gmail } = useNativeMailServices()
  return useQuery({
    ...attachmentQuery(gmail, accountId, emailId, partId),
    select: attachmentData,
  })
}
