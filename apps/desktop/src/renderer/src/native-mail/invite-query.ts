import { queryOptions } from '@tanstack/react-query'
import { mergeInvites, type CalendarInvite } from '../calendar-invite'
import { readCalendarInvites } from '../calendar-parser'
import { nativeMailKeys } from '../native-mail-cache'
import { accountOf } from './combined-ids'
import { attachmentData } from './attachment-data'
import type { NativeAttachment, NativeGmailClient } from './contracts'

const maxInviteBytes = 1024 * 1024
export const isCalendarFile = (file: NativeAttachment) =>
  ['text/calendar', 'application/ics'].includes(file.contentType.toLowerCase()) ||
  /\.ics$/i.test(file.filename)

export const inviteFiles = (attachments: NativeAttachment[] = []) =>
  attachments
    .filter((file) => isCalendarFile(file) && (file.size ?? 0) <= maxInviteBytes)
    .slice(0, 4)

/** Reads an email's calendar files, ahead of time or once it is open. */
export const inviteQuery = (
  gmail: Pick<NativeGmailClient, 'attachment' | 'identities'>,
  accountId: string,
  emailId: string,
  attachments: NativeAttachment[],
) =>
  queryOptions({
    queryKey: nativeMailKeys.invites(accountId, emailId),
    staleTime: Infinity,
    queryFn: async () => {
      const found: CalendarInvite[] = []
      let failure: unknown
      let read = false
      // Without the address the event can still be added, only not answered.
      const account = await gmail.identities(accountOf(emailId) ?? accountId).then(
        (identities) => identities[0]?.email ?? '',
        () => '',
      )
      for (const file of inviteFiles(attachments))
        try {
          const data = attachmentData(
            file.data === undefined
              ? await gmail.attachment(accountId, emailId, file.id)
              : { base64: file.data },
          )
          found.push(...(await readCalendarInvites(new TextDecoder().decode(data), account)))
          read = true
        } catch (cause) {
          failure = cause
        }
      // The same invite usually comes twice, so one readable copy is enough.
      if (!read) throw failure
      return mergeInvites(found)
    },
  })
