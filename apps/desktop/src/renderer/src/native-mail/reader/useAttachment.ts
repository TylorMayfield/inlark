import { useQuery, useQueryClient } from '@tanstack/react-query'
import { attachmentData } from '../attachment-data'
import { attachmentQuery } from '../attachment-query'
import { useNativeMailServices } from '../runtime'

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
