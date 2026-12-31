import {
  nativeGmail,
  nativeGmailDrafts,
  nativeGmailFollowUp,
  nativeGmailSchedule,
  nativeGmailSenders,
  nativeJmap,
  nativeSavedMail,
} from '../jmap-native'
import { contactName, type ContactBook } from '../contacts'
import type { Invoke, NativeMailServices } from './contracts'

/** The composition root supplies the transport; features consume only the service contracts. */
export function createNativeMailServices(
  invoke: Invoke,
  /** Something the native side can call back through. */
  channel?: (receive: (id: string) => void) => unknown,
): NativeMailServices {
  return {
    jmap: nativeJmap(invoke),
    gmail: nativeGmail(invoke),
    drafts: nativeGmailDrafts(invoke),
    schedule: nativeGmailSchedule(invoke),
    followUp: nativeGmailFollowUp(invoke),
    saved: nativeSavedMail(invoke),
    ...(channel && {
      alerts: {
        show: (alert) => invoke<void>('mail_alert_show', { alert }),
        listen: (open) => invoke<void>('mail_alerts_listen', { opened: channel(open) }),
      },
    }),
    senders: nativeGmailSenders(invoke),
    people: {
      list: async () => {
        const { contacts } = await invoke<ContactBook>('contacts_list')
        return contacts.flatMap((contact) =>
          contact.emails.map(({ value }) => ({ name: contactName(contact), email: value })),
        )
      },
    },
  }
}
