import { queryOptions } from '@tanstack/react-query'
import { nativeMailKeys } from '../native-mail-cache'
import type { NativeGmailClient } from './contracts'

/** Kept a short while, so previewing a file and then saving it fetches it once. */
export const attachmentQuery = (
  gmail: Pick<NativeGmailClient, 'attachment'>,
  accountId: string,
  emailId: string,
  partId: string,
  gcTime = 60_000,
) =>
  queryOptions({
    queryKey: nativeMailKeys.attachment(accountId, emailId, partId),
    queryFn: () => gmail.attachment(accountId, emailId, partId),
    staleTime: Infinity,
    gcTime,
  })
