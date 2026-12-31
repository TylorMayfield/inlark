import {
  nativeGmail,
  nativeGmailDrafts,
  nativeGmailFollowUp,
  nativeGmailSchedule,
  nativeGmailSenders,
  nativeJmap,
} from '../jmap-native'
import { contactName, type ContactBook } from '../contacts'
import type { Invoke, NativeMailServices } from './contracts'

/** The composition root supplies the transport; features consume only the service contracts. */
export function createNativeMailServices(invoke: Invoke): NativeMailServices {
  return {
    jmap: nativeJmap(invoke),
    gmail: nativeGmail(invoke),
    drafts: nativeGmailDrafts(invoke),
    schedule: nativeGmailSchedule(invoke),
    followUp: nativeGmailFollowUp(invoke),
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
